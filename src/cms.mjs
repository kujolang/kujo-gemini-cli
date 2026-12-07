import { createHash, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { readBinding, writeBinding } from './operator-binding.mjs';

const contracts = JSON.parse(await readFile(new URL('../catalog/cms-contracts.json', import.meta.url)));
export const cmsIds = Object.keys(contracts);
const fail = (code, message) => ({ ok: false, code, message });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validPort = port => Number.isInteger(port) && port >= 1 && port <= 65535;
const validToken = token => typeof token === 'string' && /^[\x21-\x7e]{1,3000}$/.test(token);
const invocationPattern = /^gemini-[a-f0-9-]{36}$/;
const approvalPattern = /^approval-[a-f0-9]{32}$/;

export async function readCmsDocument() {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 12000) throw Error('CMS input exceeds the byte limit');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function post(port, token, route, payload, key, signal) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = request({ hostname: '127.0.0.1', port, method: 'POST', path: '/v1/abilities/' + route + '/run',
      signal, agent: false, headers: {
        Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body), ...(key ? { 'Idempotency-Key': key } : {})
      }
    }, res => {
      const chunks = [];
      let length = 0;
      res.on('data', chunk => {
        length += chunk.length;
        if (length > 262144) req.destroy(Error('CMS response exceeds limit'));
        else chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch (error) { reject(error); }
      });
    });
    const timer = setTimeout(() => req.destroy(Error('CMS timed out')), 12000);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end(body);
  });
}

function publicReceipt(receipt, id, version, invocationId) {
  if (receipt?.schema !== 'kujo.ability.receipt/v1' || receipt.ability_id !== id ||
      receipt.ability_version !== version || receipt.invocation_id !== invocationId ||
      typeof receipt.receipt_id !== 'string' || !/^[\w.-]{1,100}$/.test(receipt.receipt_id)) return null;
  return { receipt_id: receipt.receipt_id, invocation_id: invocationId, status: receipt.status,
    sha256: createHash('sha256').update(JSON.stringify(receipt)).digest('hex') };
}

export async function cms(mode, args, context, directory, signal) {
  const parent = join(context.state, 'cms');
  const binding = join(parent, context.workspace_id + '.json');
  if (mode === 'cms-bind') {
    if (!validPort(args.port) || !validToken(args.token)) return fail('invalid_input', 'Supply a loopback port and a CMS token on stdin.');
    await directory(context.state, true);
    await directory(parent, true);
    await writeBinding(binding, { port: args.port, token: args.token });
    return { ok: true };
  }
  if (mode === 'cms-revoke') {
    try {
      await directory(context.state, false);
      await directory(parent, false);
      await unlink(binding);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { ok: true };
  }

  const contract = Object.hasOwn(contracts, args.id) ? contracts[args.id] : null;
  if (!contract) return fail('invalid_input', 'Select an exact CMS Ability ID.');
  const operatorWrite = mode === 'cms-request' || mode === 'cms-apply';
  if (operatorWrite !== contract.write) return fail('approval_required', 'CMS writes require a reviewed operator request and CMS-issued approval.');
  const applying = mode === 'cms-apply';
  const input = applying ? args.document?.input : args.document;
  if (!object(input) || Object.keys(input).some(key => !Object.hasOwn(contract.input_schema.properties ?? {}, key)) ||
      (contract.input_schema.required ?? []).some(key => !Object.hasOwn(input, key))) {
    return fail('invalid_input', 'The input fields must match the CMS Ability contract.');
  }

  const invocationId = applying ? args.document.invocation_id : 'gemini-' + randomUUID();
  const key = applying ? args.document.idempotency_key : operatorWrite ? randomUUID() : '';
  const approval = applying ? args.document.approval_id : '';
  if (applying && (!invocationPattern.test(invocationId) || typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key) ||
      !approvalPattern.test(approval) || Object.keys(args.document).some(field =>
        !['input', 'invocation_id', 'idempotency_key', 'approval_id'].includes(field)))) {
    return fail('invalid_input', 'Supply the CMS approval and the original invocation and idempotency IDs with the reviewed input.');
  }
  let config;
  try {
    await directory(context.state, false);
    await directory(parent, false);
    config = await readBinding(binding);
    if (!validPort(config.port) || !validToken(config.token)) throw Error('Invalid CMS binding');
  } catch { return fail('approval_required', 'Bind this workspace to an operator-controlled loopback CMS service first.'); }

  let response;
  try {
    response = await post(config.port, config.token, contract.route, {
      input, invocation_id: invocationId, ...(approval ? { approval_id: approval } : {})
    }, key, signal);
  } catch { return fail(signal.aborted ? 'cancelled' : 'cms_unconfirmed', 'No complete CMS response. Check CMS evidence before retrying a write.'); }
  const receipt = response.body?.data?.receipt ?? response.body?.error?.details?.receipt;
  const reference = publicReceipt(receipt, args.id, contract.version, invocationId);
  if (mode === 'cms-request' && response.status === 409 && reference?.status === 'approval_required') {
    return { ...fail('approval_required', 'Review this invocation in CMS and obtain a CMS-issued approval.'),
      cms_receipt: reference, invocation_id: invocationId, idempotency_key: key };
  }
  if (response.status === 200 && reference?.status === 'succeeded' && object(response.body?.data?.result) &&
      response.body.data.ability === contract.route && response.body.ok === true) {
    return { ok: true, result: response.body.data.result, cms_receipt: reference };
  }
  const denied = [401, 403, 409].includes(response.status);
  const failure = fail(denied ? 'approval_required' : 'cms_unconfirmed',
    denied ? 'CMS denied or blocked this invocation.' : 'CMS did not return a successful canonical receipt.');
  return reference ? { ...failure, cms_receipt: reference } : failure;
}
