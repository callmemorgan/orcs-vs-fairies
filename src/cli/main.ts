#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { appendFileSync, closeSync, createReadStream, openSync } from 'node:fs';
import { TerminalSession, verifyReplayEntry } from './session';

import { MAX_SAVE_BYTES } from '../core/saves';
const MAX_REQUEST_BYTES = 2 * MAX_SAVE_BYTES + 65536;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

function parseOptions(args: string[]) {
  const options: { log?: string; replay?: string } = {};
  for (let index = 0; index < args.length; index += 2) {
    const argument = args[index], path = args[index + 1];
    if (argument !== '--log' && argument !== '--replay') throw new Error('Unknown option.');
    if (!path || path.startsWith('--')) throw new Error(`${argument} requires a path.`);
    const key = argument === '--log' ? 'log' : 'replay';
    if (options[key]) throw new Error(`${argument} was supplied more than once.`);
    options[key] = path;
  }
  if (options.replay && options.log) throw new Error('Use --replay or --log.');
  return options;
}

async function main(args: string[]) {
  if (args.includes('--help')) {
    console.log('RTS terminal protocol: newline-delimited JSON on stdin/stdout.\nOperations: start, startMatch, load, save, observe, command, advance, result.\n--log PATH writes replay entries (must be a new file).\n--replay PATH verifies a saved replay.\nSee docs/TERMINAL_AGENTS.md.');
    return;
  }
  const { replay, log } = parseOptions(args);
  if (replay) {
    const session = new TerminalSession('latest');
    const replayLines = createInterface({ input: createReadStream(replay, 'utf8'), crlfDelay: Infinity });
    let verified = 0;
    let response: unknown;
    try {
      for await (const line of replayLines) {
        if (!line.trim()) continue;
        const entryNumber = verified + 1;
        let entry: unknown;
        try {
          entry = JSON.parse(line);
        } catch (error) {
          throw new Error(`Malformed replay entry ${entryNumber}: ${errorMessage(error)}`);
        }
        response = verifyReplayEntry(session, entry, entryNumber);
        verified = entryNumber;
      }
    } finally {
      replayLines.close();
    }
    console.log(JSON.stringify({ verified, response }));
    return;
  }

  const logFile = log ? openSync(log, 'wx') : undefined;
  const session = new TerminalSession(logFile === undefined ? 'none' : 'latest');
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let response: unknown;
      try {
        if (Buffer.byteLength(line) > MAX_REQUEST_BYTES) throw new Error('Request exceeds the save envelope limit.');
        response = session.handle(JSON.parse(line));
      } catch (error) {
        console.log(JSON.stringify({ ok: false, error: errorMessage(error) }));
        continue;
      }
      // A failed append leaves the match ahead of its log, so stop before
      // accepting another request that the replay would be unable to verify.
      if (logFile !== undefined) {
        try {
          appendFileSync(logFile, JSON.stringify(session.replay[0]) + '\n');
        } catch (error) {
          const message = errorMessage(error);
          console.log(JSON.stringify({ ok: false, error: message }));
          throw error;
        }
      }
      console.log(JSON.stringify(response));
    }
  } finally {
    lines.close();
    if (logFile !== undefined) closeSync(logFile);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
