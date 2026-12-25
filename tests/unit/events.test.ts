import { describe, expect, it } from 'vitest';
import { runScene, runScript, type EventContext } from '../../src/engine/events';
import { freshState, loadDb } from './helpers';

function mockContext(db: ReturnType<typeof loadDb>, state: ReturnType<typeof freshState>, battleResults: string[] = []) {
  const calls: string[] = [];
  let toastCount = 0;
  const ctx: EventContext = {
    db,
    state,
    say: async (id) => { calls.push(`say:${id}`); },
    wait: async (ms) => { calls.push(`wait:${ms}`); },
    moveEntity: async (entity, dx, dy) => { calls.push(`move:${entity}:${dx},${dy}`); },
    startBattle: async (encounterId) => {
      calls.push(`battle:${encounterId}`);
      return battleResults.length ? (battleResults.shift() as string) : 'victory';
    },
    openShop: async (shopId) => { calls.push(`shop:${shopId}`); },
    openInn: async (innId) => { calls.push(`inn:${innId}`); },
    choose: async (_prompt, options) => {
      calls.push(`choose:${options.length}`);
      return options.length - 1;
    },
    toast: () => { toastCount++; calls.push('toast'); },
  };
  return { ctx, calls, toasts: () => toastCount };
}

describe('event script interpreter', () => {
  it('runs move, wait, item, flag, shop, battle and branch ops in order', async () => {
    const db = loadDb();
    const state = freshState(db);
    const { ctx, calls } = mockContext(db, state, ['victory', 'fled']);
    const herbBefore = state.inventory.herb || 0;
    const goldBefore = state.gold;

    await runScript(
      [
        { op: 'move', entity: 'npc_maren', dx: 0, dy: 2, wait: true },
        { op: 'wait', ms: 120 },
        { op: 'say', dialogue: 'maren_opening' },
        { op: 'giveItem', itemId: 'herb', count: 2 },
        { op: 'setFlag', flag: 'met_maren' },
        { op: 'openShop', shopId: 'copper_kettle' },
        { op: 'startBattle', encounterId: 'slime_pair' },
        { op: 'setFlag', flag: 'after_victory' },
        { op: 'if', cond: { flag: 'after_victory' }, then: [{ op: 'addGold', amount: 25 }], else: [{ op: 'addGold', amount: 999 }] },
        {
          op: 'choice', prompt: 'Pick a path',
          options: [
            { text: 'Visible', then: [{ op: 'setFlag', flag: 'picked_visible' }] },
            { text: 'Hidden by condition', condition: { flag: 'nope' }, then: [{ op: 'setFlag', flag: 'picked_hidden' }] },
          ],
        },
        { op: 'startBattle', encounterId: 'bellringer' },
        { op: 'setFlag', flag: 'after_fled_battle' },
        { op: 'end' },
        { op: 'setFlag', flag: 'after_end' },
      ],
      ctx,
    );

    expect(calls.slice(0, 9)).toEqual([
      'move:npc_maren:0,2',
      'wait:120',
      'say:maren_opening',
      'toast',
      'shop:copper_kettle',
      'battle:slime_pair',
      'toast',
      'choose:1',
      'battle:bellringer',
    ]);
    expect(state.inventory.herb).toBe(herbBefore + 2);
    expect(state.flags.met_maren).toBe(true);
    expect(state.flags.after_victory).toBe(true);
    expect(state.gold).toBe(goldBefore + 25);
    expect(state.flags.picked_visible).toBe(true);
    expect(state.flags.picked_hidden).toBeUndefined();
    // A fled battle stops the script before later steps.
    expect(state.flags.after_fled_battle).toBeUndefined();
    expect(state.flags.after_end).toBeUndefined();
  });

  it('runs the opening cutscene and sets its flags, quest, item, gold and variable', async () => {
    const db = loadDb();
    const state = freshState(db);
    const { ctx, calls } = mockContext(db, state);
    const herbBefore = state.inventory.herb || 0;
    const goldBefore = state.gold;
    const ok = await runScene('opening', ctx);
    expect(ok).toBe(true);
    expect(calls.filter((c) => c.startsWith('say:'))).toEqual(['say:opening_narration', 'say:maren_opening']);
    expect(calls).toContain('move:npc_maren:0,2');
    expect(calls).toContain('move:npc_maren:0,-2');
    expect(calls).toContain('wait:350');
    expect(state.inventory.herb).toBe(herbBefore + 1);
    expect(state.gold).toBe(goldBefore + 15);
    expect(state.flags.opening_done).toBe(true);
    expect(state.quests.bell_below.status).toBe('active');
    expect(state.variables.bells_answered).toBe(1);
  });

  it('runs the boss scene through victory and applies victory flags', async () => {
    const db = loadDb();
    const state = freshState(db);
    const { ctx, calls } = mockContext(db, state, ['victory']);
    await runScene('bellringer_fight', ctx);
    expect(calls).toContain('say:boss_intro');
    expect(calls).toContain('battle:bellringer');
    expect(calls).toContain('say:boss_after');
    expect(state.flags.boss_down).toBe(true);
    expect(state.quests.bell_below.status).toBe('complete');
    expect(state.variables.bells_answered).toBe(2);
  });

  it('stops the boss scene if the battle is abandoned', async () => {
    const db = loadDb();
    const state = freshState(db);
    let aborted = false;
    const { ctx } = mockContext(db, state, ['title']);
    const originalStart = ctx.startBattle;
    ctx.startBattle = async (id) => { aborted = true; return originalStart(id); };
    ctx.isAborted = () => aborted;
    await runScene('bellringer_fight', ctx);
    expect(state.flags.boss_down).toBeUndefined();
    expect(state.quests.bell_below).toBeUndefined();
  });

  it('opens the shop and inn scenes from dialogue choices', async () => {
    const db = loadDb();
    const state = freshState(db);
    const { ctx, calls } = mockContext(db, state);
    await runScene('shop_copper_kettle', ctx);
    await runScene('rest_wayfarer', ctx);
    expect(calls).toEqual(['shop:copper_kettle', 'inn:wayfarer_rest']);
  });
});
