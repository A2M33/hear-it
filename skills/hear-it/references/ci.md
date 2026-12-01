# hear-it in CI

The repo is also a GitHub Action. It installs hear-it, a voice (espeak-ng on Linux) and
ffmpeg if missing, reads the page, writes the problems to the job summary, uploads the MP4
and report as an artifact, and fails the step at the level you choose.

Start the app in an earlier step and pass its URL. Typical setup for a Vite/Next/Astro
project:

```yaml
name: accessibility
on: [pull_request]

jobs:
  hear-it:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm run build
      - name: Serve the build
        run: npx --yes serve -l 4173 dist &   # or: npm run preview -- --port 4173 &
      - run: npx --yes wait-on http://localhost:4173
      - uses: A2M33/hear-it@v1
        with:
          url: http://localhost:4173
          fail-on: high
```

Several pages: one step per page, each with its own `artifact-name`:

```yaml
      - uses: A2M33/hear-it@v1
        with: { url: http://localhost:4173/, artifact-name: hear-it-home }
      - uses: A2M33/hear-it@v1
        with: { url: http://localhost:4173/checkout, start: 'form', artifact-name: hear-it-checkout }
```

## Inputs

| Input | Default | |
|---|---|---|
| `url` | (required) | URL or HTML file |
| `fail-on` | `high` | `high`, `medium`, `low` or `none` |
| `start` | | CSS selector; read only that part |
| `max` | `300` | step limit |
| `video` | `true` | `false` skips ffmpeg and the MP4 (faster) |
| `out` | `hear-it-out` | output folder |
| `artifact-name` | `hear-it` | empty to skip the upload |

Outputs: `high`, `medium`, `low` (counts) and `report` (path to report.md).

Use an `ubuntu-latest` runner. On macOS runners `say` often hangs without a logged-in
session; hear-it then times out the voice and renders a silent video with captions.

## Rolling it out on an existing site

Start with `fail-on: none` so the first run only reports. Fix the high problems, then
switch to `fail-on: high`. Medium is a good target once the site is clean.

## Without the Action

Any CI with Node 18+, a browser and (for video) ffmpeg:

```
git clone --depth 1 --branch v1.0.0 https://github.com/A2M33/hear-it .hear-it
npm ci --prefix .hear-it/skills/hear-it/scripts
node .hear-it/skills/hear-it/scripts/hear.mjs http://localhost:4173 --fail-on high
```

When you are asked to set this up, read the project's existing workflow first and reuse
its build and serve steps instead of pasting the template.
