import { relative } from 'node:path';

const nameOf = (node) => (node?.type === 'MemberExpression' ? key(node.property) : key(node));
const key = (node) => node?.name ?? node?.value;
const launchers = new Set(['openDesktop', 'launchElectron', 'runElectron']);
const captures = new Set(['captureFailure', 'captureAuditFailure', 'captureFailureIn']);
const tests = new Set(['test', 'it', 'describe', 'suite']);
const reason = (node) => typeof node?.value === 'string' && node.value.trim().length > 0;

// A delay between checks for a condition is different from sleeping once
// and assuming an operation finished. Keep real rejection deadlines too.
function polling(ancestors) {
  const loop = ancestors.findLast((node) => ['ForStatement', 'WhileStatement'].includes(node.type));
  if (!loop) return false;
  const bounded = (node) =>
    ['<', '>', '<=', '>='].includes(node?.operator) ||
    (node?.type === 'LogicalExpression' && (bounded(node.left) || bounded(node.right)));
  if (loop.test?.operator === '&&' && bounded(loop.test)) return true;
  const block = ancestors.findLast((node) => node.type === 'BlockStatement');
  return block?.body.some(
    (n) =>
      n.type === 'IfStatement' &&
      (bounded(loop.test) || bounded(n.test)) &&
      ['ReturnStatement', 'ThrowStatement'].includes(n.consequent.type),
  );
}

const safety = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const source = context.sourceCode;
    const fixture =
      relative(context.cwd, context.filename).replaceAll('\\', '/') === 'tests/desktop-fixture.mjs';
    const aliases = new Map();
    const diagnostics = new Set();
    let launch,
      evidence = false;
    const report = (node, message) => context.report({ node, message });
    const raw = (node) => {
      if (!fixture) report(node, 'Use the shared Electron launcher in desktop-fixture.mjs.');
    };
    const name = (node) => aliases.get(nameOf(node)) ?? nameOf(node);
    const suppression = (node) =>
      report(node, 'Run the full suite or record a specific reason with the skip or todo option.');
    return {
      ImportDeclaration(node) {
        if (node.source.value === 'electron') raw(node);
        for (const spec of node.specifiers) {
          const imported = key(spec.imported);
          if (imported === '_electron') raw(spec);
          if (imported) aliases.set(spec.local.name, imported);
          if (captures.has(imported) && /\/(desktop-fixture|accessibility)\.mjs$/.test(node.source.value))
            diagnostics.add(spec.local.name);
          if (node.source.value === 'node:test' && spec.type === 'ImportDefaultSpecifier')
            aliases.set(spec.local.name, 'test');
        }
      },
      ImportExpression(node) {
        if (node.source.value === 'electron') raw(node);
      },
      MemberExpression(node) {
        if (key(node.property) === '_electron') raw(node);
      },
      Property(node) {
        const k = key(node.key);
        if (k === '_electron') raw(node);
        if (
          node.parent.type === 'ObjectPattern' &&
          ['setTimeout', 'openDesktop', 'launchElectron', 'runElectron', 'test'].includes(k)
        )
          aliases.set(node.value.name, k);
        if (!['only', 'skip', 'todo'].includes(k)) return;
        const call = node.parent.parent;
        if (
          call.type === 'CallExpression' &&
          tests.has(name(call.callee)) &&
          node.value.value !== false &&
          (k === 'only' || !reason(node.value))
        )
          suppression(node);
      },
      CallExpression(node) {
        const fn = name(node.callee);
        const [first] = node.arguments;
        if (fn === 'require' && first?.value === 'electron' && node.parent.id?.type !== 'ObjectPattern')
          raw(node);
        if (
          ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync'].includes(fn) &&
          /(^|[\\/\s])electron(?:\.exe)?(?:\s|$)/i.test(first?.value ?? '')
        )
          raw(node);
        if (fn === 'launch' && /^_?electron$/i.test(name(node.callee.object))) raw(node);
        if (!fixture && launchers.has(fn)) launch ??= node;
        if (diagnostics.has(node.callee.name) && node.parent.type === 'AwaitExpression') {
          const handler = source.getAncestors(node).findLast((n) => n.type === 'CatchClause');
          if (
            handler?.param?.name &&
            node.arguments.some((a) => a.name === handler.param.name) &&
            handler.body.body.some(
              (n) =>
                n.type === 'ThrowStatement' &&
                n.argument.name === handler.param.name &&
                n.range[0] > node.range[1],
            )
          )
            evidence = true;
        }
        if (
          ['only', 'skip', 'todo'].includes(fn) &&
          (tests.has(name(node.callee.object)) || fn === 'only' || !reason(first))
        )
          suppression(node);
        if (
          fn === 'waitForTimeout' ||
          (fn === 'wait' && typeof first?.value === 'number') ||
          fn === 'setTimeout' ||
          (node.arguments.length && ['delay', 'sleep'].includes(fn))
        ) {
          if (
            fn === 'setTimeout' &&
            ['FunctionExpression', 'ArrowFunctionExpression'].includes(first?.type) &&
            /\breject\s*\(/.test(source.getText(first))
          )
            return;
          if (!polling(source.getAncestors(node)))
            report(node, 'Wait for an observable condition instead of a fixed delay.');
        }
      },
      'Program:exit'() {
        if (launch && !evidence)
          report(launch, 'Await failure capture in a catch block and rethrow before cleanup.');
        for (const comment of source.getAllComments()) {
          if (
            /^\s*eslint-disable/.test(comment.value) ||
            (/^\s*(?:c8|istanbul|node:coverage)\s+(ignore|disable)/.test(comment.value) &&
              !/\s--\s+\S/.test(comment.value))
          )
            report(comment, 'Keep test lint checks enabled and explain any coverage exclusion.');
        }
      },
    };
  },
};

export const testSafety = {
  files: ['tests/**/*.{js,cjs,mjs,ts,tsx}'],
  linterOptions: { noInlineConfig: true },
  plugins: { clockstitch: { rules: { 'test-safety': safety } } },
  rules: { 'clockstitch/test-safety': 'error' },
};
