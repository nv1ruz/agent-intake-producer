import { main } from './keygen.cli.js';
import { runCli } from './run-cli.utility.js';

runCli(() => main(process.argv.slice(2)));
