// End to end: real server process, real ffmpeg clips, uploads + watch folder, sync, streaming, shares, Resolve export.
// The tests live in test/e2e/ and run in this order against the one server that setup.ts starts.
import './e2e/setup.ts';
import './e2e/library.ts';
import './e2e/team.ts';
import './e2e/work.ts';
import './e2e/review.ts';
