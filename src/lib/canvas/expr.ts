/** Arithmetic written by the model. It is parsed here and never run as code. */
export type Env = Readonly<Record<string, number>>;
type Node = { n: number } | { name: string } | { op: string; args: Node[] };
export class ExprError extends Error {}

const calls: Record<string, [number, number, (...a: number[]) => number]> = {
  min: [1, 6, Math.min],
  max: [1, 6, Math.max],
  abs: [1, 1, Math.abs],
  sqrt: [1, 1, Math.sqrt],
  pow: [2, 2, Math.pow],
  exp: [1, 1, Math.exp],
  ln: [1, 1, Math.log],
  round: [1, 1, Math.round],
  floor: [1, 1, Math.floor],
  ceil: [1, 1, Math.ceil],
  if: [3, 3, (c, a, b) => (c ? a : b)],
};

const binary: Record<string, (a: number, b: number) => number> = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
  "%": (a, b) => a % b,
  "^": (a, b) => a ** b,
  "<": (a, b) => Number(a < b),
  ">": (a, b) => Number(a > b),
  "<=": (a, b) => Number(a <= b),
  ">=": (a, b) => Number(a >= b),
  "==": (a, b) => Number(a === b),
};

const level: Record<string, number> = {
  "<": 1,
  ">": 1,
  "<=": 1,
  ">=": 1,
  "==": 1,
  "+": 2,
  "-": 2,
  "*": 3,
  "/": 3,
  "%": 3,
  "^": 5,
};

export function parse(source: string, names: ReadonlySet<string>) {
  if (source.length > 240) throw new ExprError("too long");
  const tokens = source.match(/\d+(?:\.\d+)?|[a-z_][a-z0-9_]*|<=|>=|==|[-+*/%^<>(),]|\S/gi) ?? [];
  let at = 0,
    depth = 0;
  const take = (token: string) => {
    if (tokens[at++] !== token) throw new ExprError("expected " + token);
  };
  function atom(): Node {
    const token = tokens[at++];
    if (token === undefined) throw new ExprError("ends early");
    if (/^\d/.test(token)) return { n: Number(token) };
    if (token === "-") return { op: "-", args: [{ n: 0 }, climb(4)] };
    if (token === "(") {
      const inner = climb(1);
      take(")");
      return inner;
    }
    if (!/^[a-z_]/i.test(token)) throw new ExprError("unexpected " + token);
    if (tokens[at] !== "(") {
      if (!names.has(token)) throw new ExprError("unknown name " + token);
      return { name: token };
    }
    if (!Object.hasOwn(calls, token)) throw new ExprError("unknown function " + token);
    at++;
    const args = [climb(1)];
    while (tokens[at] === ",") {
      at++;
      args.push(climb(1));
    }
    take(")");
    if (args.length < calls[token][0] || args.length > calls[token][1])
      throw new ExprError("wrong arguments for " + token);
    return { op: token, args };
  }
  function climb(low: number): Node {
    if (++depth > 40) throw new ExprError("too deep");
    let left = atom();
    for (
      let token = tokens[at];
      token !== undefined && Object.hasOwn(level, token) && level[token] >= low;
      token = tokens[at]
    ) {
      at++;
      left = { op: token, args: [left, climb(token === "^" ? level[token] : level[token] + 1)] };
    }
    depth--;
    return left;
  }
  const tree = climb(1);
  if (at < tokens.length) throw new ExprError("unexpected " + tokens[at]);
  return (env: Env) => run(tree, env);
}

function run(node: Node, env: Env): number {
  if ("n" in node) return node.n;
  if ("name" in node) return env[node.name] ?? NaN;
  const args = node.args.map((a) => run(a, env));
  return Object.hasOwn(binary, node.op)
    ? binary[node.op](args[0], args[1])
    : calls[node.op][2](...args);
}
