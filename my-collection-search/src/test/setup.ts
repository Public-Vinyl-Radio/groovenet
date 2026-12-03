// Runs before every test file (vitest `setupFiles`).
//
// Testing Library's `findBy*` and `waitFor` give up after 1000 ms by default.
// That is plenty on an idle machine, but a CPU-starved one (a full coverage run
// beside a compiling dev stack, a busy CI shard) can spend more than a second on
// a single render-and-open step, and the query then fails with "Unable to find"
// although the UI was about to appear (#791). Wait up to just under vitest's 5 s
// test timeout instead: a passing test still returns the moment its element
// shows up, so only a genuinely failing one waits longer.
//
// Do not pass `{ timeout }` to individual queries to paper over load; if a test
// needs more than this, the test (or the component) is the problem.
//
// Menu and dialog motion is switched off separately, in `renderWithProviders`.
import { configure } from "@testing-library/dom";

configure({ asyncUtilTimeout: 4000 });
