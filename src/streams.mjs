// Assemble only incomplete frames. Complete lines borrow the current chunk.
export function lineReader(consume, limit) {
  let pending = Buffer.alloc(0);
  let length = 0;
  return {
    push(chunk) {
      for (let offset = 0; offset < chunk.length;) {
        const newline = chunk.indexOf(10, offset);
        const end = newline === -1 ? chunk.length : newline;
        const part = chunk.subarray(offset, end);
        if (length + part.length > limit) throw Error('Frame exceeds limit');
        if (!length && newline !== -1) {
          consume(part);
        } else {
          const size = length + part.length;
          if (size > pending.length) {
            const next = Buffer.allocUnsafe(Math.min(limit, Math.max(size, pending.length * 2)));
            pending.copy(next, 0, 0, length);
            pending = next;
          }
          part.copy(pending, length);
          length = size;
          if (newline !== -1) {
            consume(pending.subarray(0, length));
            length = 0;
          }
        }
        offset = end + 1;
      }
    },
    finish() {
      if (length) consume(pending.subarray(0, length));
      length = 0;
    }
  };
}

export function geminiObserver(limit) {
  let started = false;
  let blank = false;
  let finalOnly = false;
  let invalid = false;
  let initialized = false;
  let session_id = null;
  let model = null;
  let lastIsResult = false;
  let lastPassed = false;
  let tool_error_count = 0;
  let blocked = false;
  const reader = lineReader(bytes => {
    if (invalid) return;
    const text = bytes.toString('utf8');
    if (!text.trim()) {
      blank = started;
      return;
    }
    if (blank || finalOnly) {
      invalid = true;
      return;
    }
    let event;
    const line = started ? text : text.trimStart();
    try { event = JSON.parse(line); }
    catch {
      // Earlier versions trimmed the whole stream, including non-JSON whitespace
      // after its last value. Accept that only if this is the final nonblank line.
      const trimmed = line.trimEnd();
      if (trimmed === line) { invalid = true; return; }
      try { event = JSON.parse(trimmed); finalOnly = true; }
      catch { invalid = true; return; }
    }
    started = true;
    if (!initialized && event?.type === 'init') {
      initialized = true;
      if (typeof event.session_id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(event.session_id)) session_id = event.session_id;
      if (typeof event.model === 'string' && /^[a-zA-Z0-9_./:-]{1,128}$/.test(event.model)) model = event.model;
    }
    lastIsResult = event?.type === 'result';
    lastPassed = lastIsResult && event.status === 'success';
    if (event?.type === 'tool_result' && event.status === 'error') tool_error_count++;
    if (event?.type === 'error' && event.severity === 'warning' &&
        typeof event.message === 'string' && event.message.startsWith('Agent execution blocked:')) blocked = true;
  }, limit);
  return {
    push: reader.push,
    outcome(code) {
      reader.finish();
      let completion = code === 0 ? 'unconfirmed' : 'failed';
      if (invalid) {
        return { completion, session_id: null, model: null, tool_error_count: 0,
          host_exit_code: Number.isInteger(code) ? code : null };
      }
      if (lastIsResult && !lastPassed) completion = 'failed';
      else if (code === 0 && session_id && lastIsResult) completion = 'reported';
      if (tool_error_count) completion = 'tool_error';
      if (blocked) completion = 'blocked';
      return { completion, session_id, model, tool_error_count, host_exit_code: Number.isInteger(code) ? code : null };
    }
  };
}
