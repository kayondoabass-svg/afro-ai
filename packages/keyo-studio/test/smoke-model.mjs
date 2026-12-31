// Writes the synthetic fixture model used to smoke-test installed packages.
import { writeFixture } from './fixture.mjs';
if (!process.argv[2]) throw new Error('Usage: node test/smoke-model.mjs OUTPUT_DIRECTORY');
await writeFixture(process.argv[2]);
