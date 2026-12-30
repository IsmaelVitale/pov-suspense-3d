#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const RULES = [
  {
    id: "no-three-clock",
    pattern: /\bnew\s+THREE\.Clock\b|\bTHREE\.Clock\b/,
    message: "THREE.Clock was deprecated in r183 and breaks frame determinism. Derive t = frame / fps.",
  },
  {
    id: "no-legacy-postprocessing",
    pattern: /\bEffectComposer\b|\bnew\s+THREE\.PostProcessing\b|\bSSRPass\b|\bGTAOPass\b|\bSSAOPass\b|\bTAARenderPass\b|\bGammaCorrectionShader\b/,
    message: "Legacy post-processing passes were removed in Three.js r188. Use new THREE.RenderPipeline(renderer) + TSL pass().",
  },
  {
    id: "no-pcf-soft-shadowmap",
    pattern: /\bPCFSoftShadowMap\b/,
    message: "THREE.PCFSoftShadowMap was removed in r186. Use THREE.PCFShadowMap.",
  },
  {
    id: "no-light-probe",
    pattern: /\bnew\s+THREE\.LightProbe\b/,
    message: "THREE.LightProbe was removed in r188. Use LightProbeGrid.",
  },
  {
    id: "no-render-async",
    pattern: /\.renderAsync\s*\(/,
    message: "renderer.renderAsync() is deprecated. Await renderer.init() once, then call synchronous render().",
  },
  {
    id: "no-srgb-encoding",
    pattern: /\bsRGBEncoding\b/,
    message: "THREE.sRGBEncoding was removed. Use THREE.SRGBColorSpace.",
  },
  {
    id: "no-examples-jsm-import",
    pattern: /from\s+["']three\/examples\/jsm\//,
    message: "Import addons from 'three/addons/...' instead of 'three/examples/jsm/...'.",
  },
  {
    id: "no-core-three-import",
    pattern: /from\s+["']three["']/,
    message: "Do not mix 'three' and 'three/webgpu'. Import exclusively from 'three/webgpu' and 'three/tsl'.",
  },
  {
    id: "no-raw-gltf-clone",
    pattern: /gltf\.scene\.clone\s*\(/,
    message: "Use SkeletonUtils.clone(gltf.scene) so rigged characters never share skeletons.",
  },
  {
    id: "no-nondeterministic-random",
    pattern: /\bMath\.random\s*\(/,
    message: "Math.random() breaks max_diff === 0 determinism. Use deterministic hashing or seeded PRNG.",
  },
  {
    id: "no-wall-clock-in-engine",
    pattern: /\bDate\.now\s*\(|\bperformance\.now\s*\(|\brequestAnimationFrame\s*\(/,
    engineOnly: true,
    message: "Wall-clock timers and requestAnimationFrame are forbidden inside engine/ modules.",
  },
  {
    id: "no-crossfade-to",
    pattern: /\.crossFadeTo\s*\(/,
    engineOnly: true,
    message: "action.crossFadeTo() depends on playback history and breaks out-of-order seek(). Compute clip weights purely from t.",
  },
  {
    id: "no-mixer-delta-update",
    pattern: /mixer\.update\s*\(\s*(?!0\s*\))[^)]+\)/,
    engineOnly: true,
    message: "Do not call mixer.update(delta). Set action.time purely from t and call mixer.update(0) or mixer.setTime(t).",
  },
];

function collectFiles(targets) {
  const files = [];
  const exts = new Set([".js", ".mjs", ".ts", ".html"]);

  function walk(targetPath) {
    const abs = path.resolve(targetPath);
    if (!fs.existsSync(abs)) return;
    const stat = fs.statSync(abs);
    if (stat.isFile()) {
      if (exts.has(path.extname(abs).toLowerCase())) {
        files.push(abs);
      }
      return;
    }
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      walk(path.join(abs, entry.name));
    }
  }

  for (const t of targets) walk(t);
  return files;
}

function lintFile(filePath, projectRoot) {
  const rel = path.relative(projectRoot, filePath).replace(/\\/g, "/");
  const isEngine = rel.startsWith("engine/");
  const content = fs.readFileSync(filePath, "utf8");
  const lines = content.split(/\r?\n/);
  const issues = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

    for (const rule of RULES) {
      if (rule.engineOnly && !isEngine) continue;
      if (rule.pattern.test(line)) {
        issues.push({
          file: rel,
          line: i + 1,
          rule: rule.id,
          message: rule.message,
          snippet: trimmed,
        });
      }
    }
  }

  return issues;
}

function main() {
  const { positionals } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: true },
    },
  });

  const projectRoot = process.cwd();
  const targets = positionals.length > 0 ? positionals : ["engine", "lab"];
  const files = collectFiles(targets);

  const findings = [];
  for (const f of files) {
    findings.push(...lintFile(f, projectRoot));
  }

  const report = {
    passed: findings.length === 0,
    filesChecked: files.length,
    issueCount: findings.length,
    findings,
  };

  console.log(JSON.stringify(report, null, 2));
  process.exit(report.passed ? 0 : 1);
}

main();