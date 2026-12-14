// Verifies the token and shows which repos will be tracked. Usage: npm run check
import { config, configProblems } from '../src/config.js';
import { gh, getRateLimit } from '../src/github.js';
import { listRepos } from '../src/tracker.js';

configProblems().forEach((p) => console.warn('⚠ ' + p));
if (config.ownerType === 'org' && !config.owner) process.exit(1);
if (config.ownerType === 'user' && !config.token) process.exit(1);

if (config.token) {
  try {
    const { data } = await gh('/user', { token: config.token });
    console.log(`✓ Token works — signed in as ${data.login}`);
  } catch (e) {
    console.error(`✗ Token rejected: ${e.message}`);
    process.exit(1);
  }
}

try {
  const repos = await listRepos();
  console.log(`✓ ${repos.length} repo(s) will be tracked:`);
  for (const r of repos) console.log(`   ${r.private ? '🔒' : '  '} ${r.full_name}  (last push ${r.pushed_at?.slice(0, 10) ?? 'never'})`);
} catch (e) {
  console.error(`✗ Could not list repos: ${e.message}`);
  if (e.status === 404) console.error('  Check GITHUB_OWNER / GITHUB_TEAM, and that the token can read the org (read:org).');
  process.exit(1);
}
const rl = getRateLimit();
if (rl) console.log(`Rate limit: ${rl.remaining}/${rl.limit}`);
