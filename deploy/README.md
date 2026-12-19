# Self-Hosting Pulldash

Pulldash is client-side first: the browser calls GitHub's API directly using your browser-stored OAuth or PAT token, while the lightweight Node/Bun server (`src/node/main.ts`) serves the built bundle (`dist/browser`) and proxies GitHub's Device Authorization endpoints (`/api/auth/device/*`).

Keep all private configuration under `~/.config/pulldash/` so nothing sensitive is committed to the repository.

## 1. Build the browser bundle

```sh
bun install --frozen-lockfile
bun run build:browser
```

Re-run `bun run build:browser` after pulling updates before restarting the service.

## 2. Local / Tailnet preview with `portless`

```sh
PULLDASH_HOST=127.0.0.1 PULLDASH_PORT=3002 bun run dev:node
portless alias pulldash 3002
```

Verify health and runtime config:

```sh
curl -fsS http://127.0.0.1:3002/api/health
curl -fsS http://127.0.0.1:3002/api/config
```

To restrict PR lists and repository search to one or more GitHub organizations (and unlock an org-wide **All PRs** filter), set `PULLDASH_ORGS=my-org` (comma-separated for multiple) in `~/.config/pulldash/env`.

## 3. User `systemd` + `cloudflared` (Cloudflare Access)

1. Copy the templates into private local config paths:
   - `deploy/env.example` -> `~/.config/pulldash/env`
   - `deploy/tunnel.yml.example` -> `~/.config/pulldash/tunnel.yml` (set your hostname)
   - `deploy/pulldash.service.example` -> `~/.config/systemd/user/pulldash.service` (set `WorkingDirectory`)
   - `deploy/pulldash-tunnel.service.example` -> `~/.config/systemd/user/pulldash-tunnel.service` (set tunnel name & credentials file)
2. Protect the public hostname in Cloudflare Zero Trust / Cloudflare Access before starting the tunnel.
3. Enable and start the units:

```sh
systemctl --user daemon-reload
systemctl --user enable --now pulldash.service
systemctl --user enable --now pulldash-tunnel.service
```

## 4. Opt-in Rich HTML Previews in PR Descriptions

PR descriptions support opt-in fenced `html-preview` and `pr-html` blocks rendered inside a strictly sandboxed `<iframe srcDoc>` (`sandbox="allow-scripts"`, no `allow-same-origin`, strict CSP, automatic height sizing, and dark/light theme support).

To keep `github.com` tidy, wrap the fenced block in `<details>`:

````markdown
<details>
<summary>Visual Walkthrough</summary>

```html-preview
<style>
  .card {
    padding: 12px 16px;
    border: 1px solid var(--pd-border);
    border-radius: 8px;
    background: var(--pd-surface);
  }
</style>
<div class="card">
  <strong>Before → After</strong>
  <p>Rendered live in Pulldash; collapsed cleanly on github.com.</p>
</div>
```

</details>
````

Theme CSS variables available inside preview blocks: `--pd-bg`, `--pd-surface`, `--pd-fg`, `--pd-muted`, `--pd-border`, `--pd-accent` (also aliased as `--bg`, `--surface`, `--fg`, `--muted`, `--border`, `--accent`), plus `html[data-theme="dark"|"light"]`.
