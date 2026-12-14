import http from "node:http";
import { pathToFileURL } from "node:url";
import "dotenv/config";
import { SlimLocalFixer } from "./runner.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtml(repoRoot: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>SentinelOps — Slim Local Fixer & Approval Queue</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #090d16; color: #e2e8f0; margin: 0; padding: 24px; }
    .wrap { max-width: 1040px; margin: 0 auto; }
    .card { background: #0d1320; border: 1px solid #1e293b; border-radius: 10px; padding: 18px; margin-bottom: 18px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    .muted { color: #94a3b8; font-size: 13px; }
    code, pre { font-family: ui-monospace, SFMono-Regular, monospace; }
    textarea { width: 100%; min-height: 110px; background: #05080f; color: #e2e8f0; border: 1px solid #334155; border-radius: 8px; padding: 10px; font-family: ui-monospace, monospace; font-size: 12px; box-sizing: border-box; }
    button { border: none; border-radius: 7px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
    .btn-primary { background: #10b981; color: #052e16; }
    .btn-approve { background: #10b981; color: #052e16; }
    .btn-reject { background: #ef4444; color: #ffffff; margin-left: 8px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; }
    .PENDING_APPROVAL { background: rgba(245,158,11,0.15); color: #fcd34d; border: 1px solid rgba(245,158,11,0.4); }
    .APPROVED { background: rgba(16,185,129,0.15); color: #6ee7b7; border: 1px solid rgba(16,185,129,0.4); }
    .REJECTED { background: rgba(239,68,68,0.15); color: #fca5a5; border: 1px solid rgba(239,68,68,0.4); }
    pre.diff { background: #05080f; border: 1px solid #1e293b; border-radius: 8px; padding: 12px; overflow-x: auto; font-size: 12px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>SentinelOps Slim Local Fixer</h1>
      <div class="muted">
        REPO_ROOT: <code>${escapeHtml(repoRoot)}</code> &bull; Strict human gate: patches apply to disk only on Approve. Never runs git commit/push.
      </div>
    </div>

    <div class="card">
      <h2 style="margin-top:0;font-size:15px;">Import FixHandoffBundle (handoff.json)</h2>
      <textarea id="bundleInput" placeholder="Paste handoff.json exported from the Vercel GitHub Scanner..."></textarea>
      <div style="margin-top:10px;display:flex;align-items:center;gap:12px;">
        <button class="btn-primary" onclick="importBundle()">Import & Stage Proposals</button>
        <span id="importStatus" class="muted"></span>
      </div>
    </div>

    <div class="card">
      <h2 style="margin-top:0;font-size:15px;">Local Patch Approval Queue</h2>
      <div id="proposals">Loading proposals...</div>
    </div>
  </div>

  <script>
    async function loadProposals() {
      const res = await fetch('/api/proposals');
      const items = await res.json();
      const container = document.getElementById('proposals');
      if (!items.length) {
        container.innerHTML = '<div class="muted">No patch proposals queued yet. Import a handoff bundle above.</div>';
        return;
      }
      container.innerHTML = items.map(p => \`
        <div class="card" style="background:#070b13;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <span class="badge \${p.status}">\${p.status}</span>
              <code style="margin-left:8px;color:#6ee7b7;">\${p.file_path}</code>
              <span class="muted" style="margin-left:8px;">\${p.proposal_id}</span>
            </div>
            \${p.status === 'PENDING_APPROVAL' ? \`
              <div>
                <button class="btn-approve" onclick="decide('\${p.proposal_id}', 'approve')">Approve & Apply to Disk</button>
                <button class="btn-reject" onclick="decide('\${p.proposal_id}', 'reject')">Reject</button>
              </div>
            \` : ''}
          </div>
          <p style="font-size:13px;color:#cbd5e1;">\${p.rationale.replace(/</g, '&lt;')}</p>
          <pre class="diff">\${p.unified_diff.replace(/</g, '&lt;')}</pre>
        </div>
      \`).join('');
    }

    async function importBundle() {
      const status = document.getElementById('importStatus');
      status.textContent = 'Inspecting files via local MCP + Ollama...';
      try {
        const raw = JSON.parse(document.getElementById('bundleInput').value);
        const res = await fetch('/api/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(raw)
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || 'Import failed');
        status.textContent = \`Done: queued \${out.proposalsQueued} proposal(s) from \${out.totalFindings} finding(s).\`;
        await loadProposals();
      } catch (err) {
        status.textContent = 'Error: ' + err.message;
      }
    }

    async function decide(id, action) {
      const res = await fetch(\`/api/proposals/\${encodeURIComponent(id)}/\${action}\`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewer: 'local-operator' })
      });
      const out = await res.json();
      if (!res.ok) {
        alert(out.error || 'Action failed');
      }
      await loadProposals();
    }

    loadProposals();
  </script>
</body>
</html>`;
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text.trim() ? JSON.parse(text) : {};
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

export function createLocalFixerServer(fixer: SlimLocalFixer): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderHtml(fixer.repoRoot));
        return;
      }

      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, {
          status: "ok",
          repoRoot: fixer.repoRoot,
          ollamaModel: fixer.modelConfig.ollamaModel,
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/proposals") {
        const proposals = await fixer.listProposals();
        sendJson(res, 200, proposals);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/import") {
        const body = await readJsonBody(req);
        const result = await fixer.importHandoffBundle(body);
        sendJson(res, 200, result);
        return;
      }

      const approveMatch = /^\/api\/proposals\/([^/]+)\/approve$/.exec(url.pathname);
      if (req.method === "POST" && approveMatch) {
        const proposalId = decodeURIComponent(approveMatch[1]!);
        const body = (await readJsonBody(req)) as {
          reviewer?: string;
          reason?: string;
        };
        const out = await fixer.approveProposal(
          proposalId,
          body.reviewer,
          body.reason,
        );
        sendJson(res, 200, out);
        return;
      }

      const rejectMatch = /^\/api\/proposals\/([^/]+)\/reject$/.exec(url.pathname);
      if (req.method === "POST" && rejectMatch) {
        const proposalId = decodeURIComponent(rejectMatch[1]!);
        const body = (await readJsonBody(req)) as {
          reviewer?: string;
          reason?: string;
        };
        const out = await fixer.rejectProposal(
          proposalId,
          body.reviewer,
          body.reason,
        );
        sendJson(res, 200, out);
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : "Request failed",
      });
    }
  });
}

async function main(): Promise<void> {
  const repoRoot = process.env.REPO_ROOT ?? process.cwd();
  const port = Number(process.env.LOCAL_FIXER_PORT ?? "4010");
  const fixer = new SlimLocalFixer({ repoRoot });
  const server = createLocalFixerServer(fixer);

  server.listen(port, "127.0.0.1", () => {
    console.log(
      `SentinelOps Slim Local Fixer listening on http://127.0.0.1:${port} (REPO_ROOT=${fixer.repoRoot})`,
    );
  });
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error("Slim Local Fixer failed to start:", err);
    process.exitCode = 1;
  });
}
