import { ARMOR_COLORS, DEFAULT_LOOK, HELMET_NAMES, PACK_NAMES, SUIT_COLORS, VISOR_COLORS, sanitizeLook } from '@4dtag/shared';
import { parseClientMsg } from '../src/validate';

let fails = 0;
const ok = (n: string, c: boolean, i = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${i ? '  ' + i : ''}`); if (!c) fails++; };

ok('default look is valid', JSON.stringify(sanitizeLook(DEFAULT_LOOK)) === JSON.stringify(DEFAULT_LOOK));
ok('valid look passes through unchanged', JSON.stringify(sanitizeLook({ suit: 3, armor: 5, visor: 6, helmet: 3, pack: 2 })) === JSON.stringify({ suit: 3, armor: 5, visor: 6, helmet: 3, pack: 2 }));
const evil: unknown[] = [null, undefined, 5, 'x', [], { suit: -1 }, { suit: 99 }, { suit: 1.5 }, { suit: '2' }, { helmet: NaN }, { pack: Infinity }, { armor: {} }, { visor: 7 }];
ok('garbage never escapes the palette bounds', evil.every((e) => { const l = sanitizeLook(e); return l.suit < SUIT_COLORS.length && l.armor < ARMOR_COLORS.length && l.visor < VISOR_COLORS.length && l.helmet < HELMET_NAMES.length && l.pack < PACK_NAMES.length && Object.values(l).every(Number.isInteger); }));
ok('out-of-range fields fall back to defaults, others kept', JSON.stringify(sanitizeLook({ suit: 99, armor: 2, helmet: 1 })) === JSON.stringify({ suit: 0, armor: 2, visor: 0, helmet: 1, pack: 0 }));

const p = parseClientMsg(JSON.stringify({ t: 'look', look: { suit: 2, armor: 1, visor: 3, helmet: 2, pack: 1, evil: '<script>' } }));
ok("'look' message is accepted and sanitised (extra fields dropped)", p.ok && p.msg.t === 'look' && JSON.stringify((p.msg as { look: unknown }).look) === JSON.stringify({ suit: 2, armor: 1, visor: 3, helmet: 2, pack: 1 }));
ok("'look' without an object is rejected", !parseClientMsg(JSON.stringify({ t: 'look', look: 5 })).ok && !parseClientMsg(JSON.stringify({ t: 'look' })).ok);
const h = parseClientMsg(JSON.stringify({ t: 'hello', v: 1, name: 'A', look: { helmet: 99, pack: 2 } }));
ok('hello carries a sanitised look', h.ok && h.msg.t === 'hello' && h.msg.look?.helmet === 0 && h.msg.look?.pack === 2, JSON.stringify(h));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
