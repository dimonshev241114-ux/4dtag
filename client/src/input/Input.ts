import { BTN, type InputCmd } from '@4dtag/shared';

/** Keyboard + mouse capture. Produces one InputCmd per simulation tick. */
export class Input {
  private keys = new Set<string>();
  private mouse = new Set<number>();
  yaw = 0;
  pitch = 0;
  sensitivity = 0.0022;
  locked = false;
  private seq = 0;
  /** test hook: overrides physical keys when set */
  /** gadget slots (0-based) pressed since last taken */
  private gadgetQueue: number[] = [];
  /** test hook / alternative input sources */
  queueGadget(slot: number) { this.gadgetQueue.push(slot); }
  takeGadget(): number | null { return this.gadgetQueue.length ? this.gadgetQueue.shift()! : null; }
  override: Partial<{ moveX: number; moveZ: number; buttons: number }> | null = null;

  constructor(private canvas: HTMLElement, private onLockChange: (locked: boolean) => void) {
    window.addEventListener('keydown', (e) => {
      // game keys only count while the pointer is captured; otherwise menus/text fields must work normally
      if (!this.locked) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      this.keys.add(e.code);
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (m && !e.repeat) { this.gadgetQueue.push(Number(m[1]) - 1); if (this.gadgetQueue.length > 4) this.gadgetQueue.shift(); }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.clear(); });
    document.addEventListener('mousedown', (e) => { if (this.locked) { this.mouse.add(e.button); e.preventDefault(); } });
    document.addEventListener('mouseup', (e) => this.mouse.delete(e.button));
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.yaw -= e.movementX * this.sensitivity;
      this.pitch -= e.movementY * this.sensitivity;
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch));
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) { this.keys.clear(); this.mouse.clear(); }
      this.onLockChange(this.locked);
    });
  }

  requestLock() {
    this.canvas.requestPointerLock?.();
  }

  pressed(code: string) { return this.keys.has(code); }

  sample(): InputCmd {
    const k = this.keys;
    let moveX = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    let moveZ = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    let buttons = 0;
    if (k.has('Space')) buttons |= BTN.JUMP;
    if (k.has('ShiftLeft') || k.has('ShiftRight')) buttons |= BTN.SPRINT;
    if (k.has('ControlLeft') || k.has('KeyC')) buttons |= BTN.CROUCH;
    if (k.has('KeyE') || this.mouse.has(2)) buttons |= BTN.HOOK;
    if (this.override) {
      moveX = this.override.moveX ?? moveX;
      moveZ = this.override.moveZ ?? moveZ;
      buttons = this.override.buttons ?? buttons;
    }
    return { seq: this.seq++, moveX, moveZ, yaw: this.yaw, pitch: this.pitch, buttons };
  }
}
