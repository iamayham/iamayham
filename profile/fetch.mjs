// Reads public GitHub data for the profile cards and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. Without one it prints a message and exits cleanly,
// and render.mjs falls back to clearly labelled sample data.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;
const login = process.env.GITHUB_USER || config.username;

if (!token) {
  console.log('fetch: no GITHUB_TOKEN set, so no data was fetched. The cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) {
    throw new Error(`GitHub GraphQL failed (${res.status}): ${JSON.stringify(body.errors || body).slice(0, 400)}`);
  }
  return body.data;
}

const userQuery = `
query($login: String!) {
  user(login: $login) {
    login
    name
    createdAt
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC) { totalCount }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

const repoQuery = `
query($login: String!, $after: String) {
  user(login: $login) {
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

const { user } = await gql(userQuery, { login });
if (!user) throw new Error(`No GitHub user called ${login}`);

let stars = 0;
const languages = {};
let after = null;
for (let page = 0; page < 20; page++) {
  const data = await gql(repoQuery, { login, after });
  const repos = data.user.repositories;
  for (const repo of repos.nodes) {
    stars += repo.stargazerCount;
    for (const edge of repo.languages.edges) {
      const name = edge.node.name;
      languages[name] ??= { size: 0, color: edge.node.color };
      languages[name].size += edge.size;
    }
  }
  if (!repos.pageInfo.hasNextPage) break;
  after = repos.pageInfo.endCursor;
}

const cc = user.contributionsCollection;
const days = cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays)
  .map((d) => ({ date: d.date, count: d.contributionCount }));

const out = {
  fetchedAt: new Date().toISOString(),
  login: user.login,
  name: user.name,
  stats: {
    commits: cc.totalCommitContributions,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: user.repositories.totalCount,
    followers: user.followers.totalCount,
  },
  totalContributions: cc.contributionCalendar.totalContributions,
  calendar: days,
  languages: Object.entries(languages)
    .map(([name, v]) => ({ name, size: v.size, color: v.color }))
    .sort((a, b) => b.size - a.size),
};

await mkdir(path.join(here, 'data'), { recursive: true });
await writeFile(path.join(here, 'data', 'github.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`fetch: saved data for ${out.login}: ${out.totalContributions} contributions, ${out.stats.repos} public repos.`);
