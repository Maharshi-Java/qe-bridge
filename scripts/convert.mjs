import process from 'node:process';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import { convertKarate } from '@qe-bridge/conversion-core';

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage: npm run --silent convert -- path/to/file.feature');
  process.exitCode = 1;
} else {
  try {
    const result = convertKarate(readFileSync(args[0], 'utf8'), args[0]);
    if (!result.ok) {
      console.error(JSON.stringify(result.errors));
      process.exitCode = 1;
    } else {
      process.stdout.write(result.code);
      if (!result.complete) {
        console.error(JSON.stringify(result.warnings));
        process.exitCode = 2;
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
