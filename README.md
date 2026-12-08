# Reversible Boolean Machine

*Reversible computation and algebraic program optimization through products of transpositions.*

A static, interactive playground. You write programs for a three-bit reversible machine, run them forward and backward, reduce them to canonical normal form, optimize them exactly with shortest paths in a Cayley graph, and prove two programs equivalent or refute it with a counterexample.

There is no build step, no backend and no dependencies. It is plain HTML, CSS and ES modules.

## Mathematical model

The machine has three bits: inputs `a`, `b` and target `c`. A state is `s = 4a + 2b + c`, so there are eight states, `000` … `111`.

The elementary instructions flip `c` when the inputs match a pattern. Each one is a transposition of two states:

```text
00!c = (000 001)    01!c = (010 011)
10!c = (100 101)    11!c = (110 111)
```

The four transpositions are disjoint, so they commute, and each is its own inverse. Together they generate the Abelian group

```text
G = S_2^4 ≅ (Z/2)^4,   |G| = 16
```

Each element is stored as a four-bit mask. The leftmost bit belongs to pattern `00`:

```text
00!c = 1000   01!c = 0100   10!c = 0010   11!c = 0001
```

Composition is bitwise XOR, the identity is `0000`, and every element is an involution. An element with mask `m` performs `c ← c ⊕ f(a,b)`, where `f` is the truth table that `m` spells out. Composing two transformations therefore *adds* their Boolean functions mod 2. Ordinary Boolean composition would instead feed outputs into inputs. For example, `AND * OR = XOR`.

The machine is **not** computationally universal. `a` and `b` can never change, so the machine reaches only 16 of the 8! permutations of its states, and it can never chain computations together.

## Language

```text
elementary   00!c  01!c  10!c  11!c
wildcards    0?!c  1?!c  ?0!c  ?1!c  ??!c      (? matches 0 or 1)
aliases      AND OR XOR NAND NOR XNOR IMPLIES NOT NOTA NOTB TRUE FALSE   (case-insensitive)
identity     id
product      juxtaposition, newline, or  *  ·  ×  ∘
comments     # …    // …
```

| alias   | definition              | mask |
|---------|-------------------------|------|
| AND     | `11!c`                  | 0001 |
| OR      | `01!c * 10!c * 11!c`    | 0111 |
| XOR     | `01!c * 10!c`           | 0110 |
| NAND    | `00!c * 01!c * 10!c`    | 1110 |
| NOR     | `00!c`                  | 1000 |
| XNOR    | `00!c * 11!c`           | 1001 |
| IMPLIES | `00!c * 01!c * 11!c`    | 1101 |
| NOT     | `??!c`                  | 1111 |
| NOTA    | `0?!c`                  | 1100 |
| NOTB    | `?0!c`                  | 1010 |
| TRUE    | `??!c`                  | 1111 |
| FALSE   | `id`                    | 0000 |

Syntax errors give a line, a column and a reason, for example: `invalid pattern symbol '2': patterns use only 0, 1 and ? (line 2, column 3)`.

## Features

- **Laboratory.** An editor with syntax highlighting and current-instruction highlighting, editable registers, single steps in both directions, run, play, reset, a program counter and an execution trace. Backward execution applies the inverse of the previous instruction to the current registers; it never restores a snapshot. *Treat as output* moves the program counter to the end, so running backward finds the unique input for a given output.
- **Normal form.** Shows the original program, its expanded transpositions, the cancelled pairs, the accumulator after each step, the canonical form, the mask, two-line notation, cycle notation in binary and decimal, the I/O mapping and the swap diagram.
- **Optimizer.** Four passes and a full report (see below).
- **Cayley graph.** The 16 elements are laid out as a Petrie projection of the 4-cube, with one edge per native instruction of the selected cost model. You can step through either the optimized shortest path or the walk of your program. Click a vertex to see its optimal program. A table lists the precomputed optima for all 16 elements.
- **Equivalence.** Two editors. The verdict comes from `normalize(P * Q⁻¹) = id`, cross-checked on all eight states. When the programs differ, you get a concrete counterexample input.
- **Paper** (the first tab). A formal write-up, *Computation as Permutation*, with definitions, theorems, proofs, algorithms and references. Its central result (Theorem 2) is that the 16 permutations recover every binary Boolean function 𝔹 × 𝔹 → 𝔹 exactly once, as `c ← c ⊕ f(a,b)`. Its tables, including all 16 functions with their permutations and optimal programs, distance distributions and a live counterexample to greedy optimality, are computed by the engine. Appendix A has worked examples and Appendix B is the language reference. *Print / save as PDF* produces a clean black-on-white version.
- **Tape Machine.** A second machine: a circular tape of n bits and a head, with three reversible instructions (`MOVE`, with powers such as `MOVE^2` and `MOVE^-1`; `FLIP`; `TOFF`). `HALT` stops when the cell under the head is 1, and a program that contains it loops back to its first instruction after its last. `SET` and `CLEAR` write a constant and are the only irreversible instructions: the debugger keeps each erased bit on a history stack so it can still step back. A run that never halts is detected when it repeats a configuration. There are fourteen example programs (NOT, AND, OR, CNOT, XOR, a half adder, SWAP, a three-input AND with a scratch cell, a lamplighter word, powers and inverses, searching for a 1, lighting the ring, a program that never halts, and erasing the ring). The page shows an animated tape, Play and Play back with a configurable delay per instruction, Step and Step back, a truth table with a garbage check, the lamplighter normal form, and the program's order and cycles as a permutation.
- **Library.** Saves programs in `localStorage`. The URL fragment (`#p=…&r=…&eqp=…&eqq=…`) holds the whole session, so any link can be shared, and the fragment is never sent to a server.

## Normalization

The normalizer makes one left-to-right pass over the expanded transpositions. It XORs each one into a four-bit accumulator. That takes O(N) time and O(1) working space, using only `TiTj = TjTi` and `TiTi = id`. The canonical form lists the surviving transpositions in the order `00, 01, 10, 11`. Each of the 16 elements has exactly one canonical form. The explanatory variant also keeps the position of the currently unpaired occurrence of each of the four transpositions, which is still O(1), so it can report which pairs cancelled.

## Optimization

Canonical normalization uses the fewest *elementary transpositions*. With wildcards, fewer *executable instructions* may be enough.

1. **Cancellation.** Removes repeated transpositions in pairs: `11!c * 01!c * 11!c ⇒ 01!c`.
2. **Condition merging.** Greedily combines patterns into native wildcards: `00!c * 10!c ⇒ ?0!c`, `00!c * 01!c * 10!c * 11!c ⇒ ??!c`.
3. **Algebraic rewriting.** Tries every identity `m = g ⊕ (m ⊕ g)` for a native wildcard or alias `g`. This includes the complement identity `m = 1111 ⊕ ¬m`, as in `OR = 0111 = 1111 ⊕ 1000 ⇒ ??!c * 00!c`. It also reports alias identities such as `AND * OR = XOR` and `AND * OR * XOR = id`.
4. **Exact minimization.** Finds a shortest path from `id` to the program's element in the Cayley graph. It uses breadth-first search when all instructions cost the same, and Dijkstra's algorithm when costs differ (they must be nonnegative). With only 16 vertices, the optimal program for every element is precomputed whenever the cost model changes.

Passes 1–3 are greedy and are there to explain the result. Pass 4 decides it and is exactly optimal. The report says whether the greedy passes had already reached the optimum.

### Cost models

| objective | native instructions | cost |
|---|---|---|
| Minimum elementary transpositions | `00!c 01!c 10!c 11!c` | 1 each |
| Minimum executable instructions | elementary + 5 wildcards | 1 each |
| Minimum weighted execution cost | elementary (always) + any wildcard or alias you tick | your numbers (≥ 0) |

Aliases are syntactic sugar: they expand to their definitions unless the weighted model makes them native. Wildcards that are not native expand to elementary transpositions. Elementary instructions are always native, so every element stays reachable. The default weights are 1 for elementary instructions, 1.5 for single wildcards and 1.25 for `??!c`.

The report shows the original, canonical and optimized programs, their instruction, transposition and weighted-cost counts, the percentage reduction, the identities applied, an algebraic and exhaustive (8-state) proof of equivalence, and the optimality guarantee. **The costs are an abstract model.** Fewer instructions or a lower weighted cost do not imply faster wall-clock execution.

## Code layout

```text
index.html
css/style.css
js/algebra.js       group G, masks, permutations, cycle notation        (pure)
js/parser.js        tokenizer/parser, wildcards, aliases, ParseError     (pure)
js/interpreter.js   Machine: forward/backward stepping, trace            (pure)
js/normalizer.js    O(N)/O(1) canonical normal form, cancellation steps  (pure)
js/optimizer.js     cost models, passes 1-4, BFS, Dijkstra, Cayley edges (pure)
js/equivalence.js   P * Q⁻¹ check with exhaustive cross-check            (pure)
js/visualization.js SVG/HTML figures
js/storage.js       localStorage library, URL fragments
js/paper.js         live tables for the Paper tab
js/tape.js          circular tape machine: language, stepping, analysis (pure)
js/ui.js            wiring
js/tapeui.js        wiring for the Tape Machine tab
tests/              node:test suites
```

None of the engine modules use the DOM; `tests/architecture.test.js` checks this.

## Tests

```sh
npm test        # node --test, needs Node ≥ 20
```

The tests are exhaustive wherever that is practical:

- The group: 16 distinct transformations, bijectivity, closure (16²), associativity (16³), identity, inverses, commutativity and self-inversion.
- Generation by the four transpositions.
- The 16 binary Boolean functions: each is recovered by exactly one permutation, on all 8 states, by both its canonical and its shortest program.
- All nine wildcard patterns on all eight states, and every alias against its Boolean function.
- Normalization of all 341 elementary programs up to length 4.
- Forward then backward execution for all 16 elements on all 8 states, plus backward recovery of the preimage of every output.
- Optimality: every cost model, checked against a brute-force search over all subsets of the native instructions. Since an optimal program never repeats an instruction, the subsets cover every candidate.
- Semantic preservation of every pass, on every program of length ≤ 3 over all 21 instructions (9 723 programs × 6 cost models).
- Equivalence of all 16 × 16 pairs, with each counterexample checked.
- Parser error positions and messages.
- Tape machine: every generator is a bijection for n = 3…7, MOVEⁿ = id, ⟨MOVE, FLIP⟩ has order n · 2ⁿ, forward then backward restores every state, the lamplighter normal form agrees with execution for every TOFF-free word up to length 5, each instruction is necessary, HALT loops step back exactly and never-halting runs are detected, SET and CLEAR merge states but step back from history, and every example computes what it claims.

## Local development

Any static file server works. ES modules will not load from `file://`.

```sh
python3 -m http.server 8000     # then open http://localhost:8000/
```

## Deployment

`.github/workflows/pages.yml` runs the test suite on every push and pull request. On `main`, if the tests pass, it copies `index.html`, `css/` and `js/` into an artifact and deploys it with GitHub Pages. To enable this, set **Settings → Pages → Source: GitHub Actions**.

All paths are relative (`./css/…`, `./js/…`), so the site works under a repository subpath such as `https://<user>.github.io/<repo>/`. Share links are built from the current location, so they work there too.

## License

MIT
