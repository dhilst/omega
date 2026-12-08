// Interpreter for the Reversible Boolean Machine. Pure: no DOM.
//
// Backward execution never restores a stored snapshot: it applies the inverse
// of the instruction before the program counter to the *current* registers.

import { applyToState, inverse, registersOf, stateOf } from './algebra.js';

export class Machine {
  /**
   * @param {Array} program parsed instructions
   * @param {{a:number,b:number,c:number}} registers initial registers
   */
  constructor(program, registers = { a: 0, b: 0, c: 0 }) {
    this.program = program;
    this.initial = stateOf(registers);
    this.state = this.initial;
    this.pc = 0;
    this.trace = [];
  }

  get registers() {
    return registersOf(this.state);
  }

  get atStart() {
    return this.pc === 0;
  }

  get atEnd() {
    return this.pc >= this.program.length;
  }

  /** Instruction that the next forward step would execute, or null. */
  get current() {
    return this.atEnd ? null : this.program[this.pc];
  }

  /** Instruction that the next backward step would undo, or null. */
  get previous() {
    return this.atStart ? null : this.program[this.pc - 1];
  }

  setRegisters(registers) {
    this.state = stateOf(registers);
    if (this.pc === 0) this.initial = this.state;
  }

  reset(registers) {
    if (registers) this.initial = stateOf(registers);
    this.state = this.initial;
    this.pc = 0;
    this.trace = [];
  }

  /** Place the program counter after the last instruction, keeping registers: treat them as outputs. */
  loadAsOutput(registers) {
    if (registers) this.state = stateOf(registers);
    this.pc = this.program.length;
    this.trace = [];
  }

  #record(direction, index, instruction, mask, before, after) {
    const step = {
      direction,
      index,
      instruction,
      mask,
      before,
      after,
      flipped: before !== after,
    };
    // Invariant: the input registers never change.
    if ((before >> 1) !== (after >> 1)) {
      throw new Error('invariant violated: input register modified');
    }
    this.trace.push(step);
    return step;
  }

  stepForward() {
    if (this.atEnd) return null;
    const index = this.pc;
    const ins = this.program[index];
    const before = this.state;
    this.state = applyToState(ins.mask, before);
    this.pc++;
    return this.#record('forward', index, ins, ins.mask, before, this.state);
  }

  stepBackward() {
    if (this.atStart) return null;
    this.pc--;
    const index = this.pc;
    const ins = this.program[index];
    const inv = inverse(ins.mask);
    const before = this.state;
    this.state = applyToState(inv, before);
    return this.#record('backward', index, ins, inv, before, this.state);
  }

  runForward() {
    while (this.stepForward());
    return this.state;
  }

  runBackward() {
    while (this.stepBackward());
    return this.state;
  }
}

/** Execute a whole program on a state, instruction by instruction. */
export function execute(program, state) {
  let s = state;
  for (const ins of program) s = applyToState(ins.mask, s);
  return s;
}

/** Execute a program backward from an output state by applying inverses in reverse order. */
export function executeBackward(program, state) {
  let s = state;
  for (let i = program.length - 1; i >= 0; i--) s = applyToState(inverse(program[i].mask), s);
  return s;
}
