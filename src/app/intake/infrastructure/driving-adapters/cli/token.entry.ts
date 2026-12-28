import { runCli } from './run-cli.utility.js';
import { main } from './token.cli.js';

runCli(() => main(process.argv.slice(2)));
