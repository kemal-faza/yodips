// Runs the "compare mobile inputs" step of ci.yaml in a throwaway repo: the
// mobile builds may only be skipped when their inputs match a known-good base.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ciYaml = readFileSync(
  resolve(here, "..", "..", ".github", "workflows", "ci.yaml"),
  "utf8",
);

function stepScript() {
  const job = ciYaml.slice(
    ciYaml.indexOf("  mobile-changes:"),
    ciYaml.indexOf("  wasm-build:"),
  );
  const body = job.slice(job.indexOf("run: |\n") + "run: |\n".length);
  return body.replace(/^ {10}/gm, "");
}

/** Commits `before`, then `after`, and returns the step's build output. */
function decide({ event, after, lastGreen = "first" }) {
  const root = mkdtempSync(join(tmpdir(), "mobile-changes-"));
  try {
    const repo = join(root, "repo");
    const bin = join(root, "bin");
    mkdirSync(repo);
    mkdirSync(bin);
    const git = (...args) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
        { cwd: repo, encoding: "utf8", stdio: "pipe" },
      ).trim();
    const commit = (files) => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(repo, path)), { recursive: true });
        writeFileSync(join(repo, path), text);
      }
      git("add", "-A");
      git("commit", "-qm", "c", "--allow-empty");
      return git("rev-parse", "HEAD");
    };
    git("init", "-q");
    git("remote", "add", "origin", repo);
    const first = commit({
      "mobile/a.kt": "1",
      "web/a.ts": "1",
      ".github/workflows/ci.yaml": "1",
    });
    for (const files of after) commit(files);

    const sha = { first, missing: "0".repeat(40), none: "" }[lastGreen];
    writeFileSync(
      join(bin, "gh"),
      lastGreen === "error" ? "#!/bin/sh\nexit 1\n" : `#!/bin/sh\necho ${sha}\n`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    const output = join(root, "output");
    execFileSync("bash", ["-e", "-c", stepScript()], {
      cwd: repo,
      stdio: "pipe",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GITHUB_EVENT_NAME: event,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_OUTPUT: output,
      },
    });
    return readFileSync(output, "utf8").trim();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const web = { "web/a.ts": "2" };
const mobile = { "mobile/a.kt": "2" };
const workflow = { ".github/workflows/ci.yaml": "2" };

describe("ci.yaml mobile build filter", () => {
  for (const event of ["pull_request", "push"]) {
    it(`${event}: skips only when mobile and workflows are unchanged`, () => {
      assert.equal(decide({ event, after: [web] }), "build=false");
      assert.equal(decide({ event, after: [mobile] }), "build=true");
      assert.equal(decide({ event, after: [workflow] }), "build=true");
    });
  }

  it("push: still builds a mobile change whose own run was not green", () => {
    assert.equal(decide({ event: "push", after: [mobile, web] }), "build=true");
  });

  it("push: builds when the last green commit is unknown", () => {
    for (const lastGreen of ["none", "missing", "error"]) {
      assert.equal(
        decide({ event: "push", after: [web], lastGreen }),
        "build=true",
        lastGreen,
      );
    }
  });

  it("a failed filter job does not skip the mobile builds", () => {
    const jobs = ciYaml.slice(ciYaml.indexOf("  wasm-build:"));
    assert.equal(
      jobs.split("needs.mobile-changes.outputs.build != 'false'").length - 1,
      2,
    );
    assert.equal(jobs.split("!cancelled() &&").length - 1, 2);
  });
});
