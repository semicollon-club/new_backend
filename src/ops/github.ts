export const repos = { fe: "homepage", be: "new_backend" } as const;
export type Repo = keyof typeof repos;
const fullName = (repo: Repo) => "semicollon-club/" + repos[repo];
const github = (repo: Repo) => "https://github.com/" + fullName(repo);
const latest = new Map<string, { expires: number; result: Promise<unknown> }>();

// No credentials or dynamic hosts. Coalesce concurrent requests and bound per-PR cache growth.
async function api<T>(repo: Repo, path: string, ttl = 600_000): Promise<T> {
  const key = fullName(repo) + path;
  const hit = latest.get(key);
  if (hit && hit.expires > Date.now()) return hit.result as Promise<T>;
  if (latest.size >= 64) latest.delete(latest.keys().next().value!);
  const result = fetch("https://api.github.com/repos/" + key, {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(4500), redirect: "error",
  }).then(async response => {
    if (!response.ok) throw new Error("GitHub unavailable");
    return response.json();
  });
  const entry = { result, expires: Date.now() + ttl };
  latest.set(key, entry);
  void result.catch(() => { entry.expires = Date.now() + 60_000; });
  return result as Promise<T>;
}

interface Run {
  id: number;
  head_sha: string;
  created_at: string;
  conclusion: string | null;
  status: string;
}

export interface Release {
  repo: Repo;
  sha: string;
  at: string;
  state: string;
  url: string;
}

type Deployment = { id: number; sha: string; created_at: string; creator: { login: string } | null };

async function vercelState(id: number, ttl?: number) {
  const states = await api<{ state: string }[]>("fe", "/deployments/" + id + "/statuses", ttl);
  return states[0]?.state ?? "unknown";
}

export async function frontendStatus() {
  return Promise.all((["main", "production"] as const).map(async branch => {
    const name = branch === "main" ? "dev" : "production";
    const env = branch === "main" ? "Preview" : "Production";
    try {
      const { sha } = await api<{ sha: string }>("fe", "/commits/" + branch);
      if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("Unknown revision");
      const deployments = await api<Deployment[]>("fe", `/deployments?environment=${env}&ref=${sha}&per_page=5`);
      const target = deployments.find(d => d.creator?.login === "vercel[bot]" && d.sha === sha);
      const state = target ? await vercelState(target.id) : "no deployment";
      return `FE ${name} · ${sha.slice(0, 8)} · Vercel ${state}`;
    } catch { return `FE ${name} · GitHub unavailable`; }
  }));
}

async function deployments(repo: Repo): Promise<Release[]> {
  if (repo === "be") {
    const runs = await api<{ workflow_runs: Run[] }>(repo,
      "/actions/workflows/deploy.yml/runs?branch=production&event=push&per_page=5");
    return runs.workflow_runs.map(run => ({
      repo, sha: run.head_sha, at: run.created_at, state: run.conclusion ?? run.status,
      url: github(repo) + "/actions/runs/" + run.id,
    }));
  }
  const list = await api<Deployment[]>(repo, "/deployments?environment=Production&per_page=5");
  return Promise.all(list.filter(d => d.creator?.login === "vercel[bot]").map(async (d, index) => {
    const state = await vercelState(d.id, index ? 3_600_000 : 600_000).catch(() => "unknown");
    return { repo, sha: d.sha, at: d.created_at, state,
      url: github(repo) + "/commit/" + d.sha };
  }));
}

async function compare(repo: Repo) {
  const data = await api<{ ahead_by: number; commits: { commit: { message: string } }[] }>(repo, "/compare/production...main");
  return {
    repo, count: data.ahead_by, url: github(repo) + "/compare/production...main",
    titles: data.commits.map(item => item.commit.message.split("\n")[0].slice(0, 120))
      .filter(title => !title.startsWith("Merge ")).slice(-5).reverse(),
  };
}

export async function releaseReport() {
  const reports = await Promise.all((["fe", "be"] as const).map(async repo => {
    const [history, pending] = await Promise.all([
      deployments(repo).catch(() => null), compare(repo).catch(() => null),
    ]);
    return { repo, history, pending };
  }));
  return reports;
}

export async function checkPull(repo: Repo, number: number) {
  const pull = await api<{ head: { sha: string } }>(repo, "/pulls/" + number, 60_000);
  if (!/^[0-9a-f]{40}$/.test(pull.head.sha)) throw new Error("Unknown revision");
  const path = "/commits/" + pull.head.sha + "/check-runs?per_page=100";
  type Check = { id: number; name: string; status: string; conclusion: string | null; app: { slug: string } | null };
  const result = await api<{ check_runs: Check[] }>(repo, path, 60_000);
  const check = result.check_runs.find(c => c.app?.slug === "github-actions" &&
    c.name === (repo === "be" ? "test" : "Lint / Typecheck / Build"));
  let step = "";
  if (check?.conclusion === "failure") {
    const job = await api<{ steps: { conclusion: string; name: string }[] }>(repo, "/actions/jobs/" + check.id, 60_000)
      .catch(() => null);
    step = job?.steps.find(s => s.conclusion === "failure")?.name.slice(0, 100) ?? "";
  }
  return { state: check?.conclusion ?? check?.status ?? "no checks", step, url: github(repo) + "/pull/" + number + "/checks" };
}
