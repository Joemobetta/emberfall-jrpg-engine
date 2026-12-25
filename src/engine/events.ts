/** Event/script interpreter used for cutscenes, NPC scenes and map triggers. */
import type { Condition, Dir, GameDb, GameState, ScriptStep } from './types';
import {
  addGold,
  evalCondition,
  giveItem,
  healParty,
  removeItem,
  setFlag,
  setQuest,
  setVar,
  unlockLore,
} from './state';

export interface EventChoiceOption {
  text: string;
  condition?: Condition;
  then?: ScriptStep[];
}

export interface EventContext {
  db: GameDb;
  state: GameState;
  say(dialogueId: string): Promise<void>;
  wait(ms: number): Promise<void>;
  choose?(prompt: string, options: { text: string; condition?: Condition }[]): Promise<number>;
  moveEntity?(entityId: string, dx: number, dy: number, opts?: { wait?: boolean }): Promise<void> | void;
  startBattle(encounterId: string): Promise<string>;
  openShop(shopId: string): Promise<void> | void;
  openInn(innId: string): Promise<void> | void;
  healParty?(): void;
  warp?(mapId: string, x: number, y: number, direction?: Dir): Promise<void> | void;
  toast?(text: string): void;
  isAborted?(): boolean;
  timeOfDay?: string;
}

/**
 * Run a list of script steps in order. `startBattle` stops the script unless the result is
 * "victory" (so fleeing or abandoning a scene does not set victory flags).
 */
export async function runScript(steps: ScriptStep[] | undefined, ctx: EventContext): Promise<void> {
  let battleResult: string | undefined;
  const condCtx = () => ({ battleResult, timeOfDay: ctx.timeOfDay });
  const aborted = () => Boolean(ctx.isAborted?.());

  for (const step of steps || []) {
    if (aborted()) return;
    if (!step || typeof step.op !== 'string') continue;
    switch (step.op) {
      case 'say':
        await ctx.say(step.dialogue);
        break;
      case 'wait':
        await ctx.wait(Math.max(0, Number(step.ms) || 0));
        break;
      case 'move':
        if (ctx.moveEntity) {
          await ctx.moveEntity(step.entity, Number(step.dx) || 0, Number(step.dy) || 0, { wait: step.wait !== false });
        }
        break;
      case 'giveItem': {
        const res = giveItem(ctx.db, ctx.state, step.itemId, step.count ?? 1);
        ctx.toast?.(res.message);
        break;
      }
      case 'removeItem':
        removeItem(ctx.db, ctx.state, step.itemId, step.count ?? 1);
        break;
      case 'addGold': {
        const amount = Number(step.amount) || 0;
        addGold(ctx.state, amount);
        ctx.toast?.(amount >= 0 ? `Received ${amount} gold.` : `Paid ${-amount} gold.`);
        break;
      }
      case 'setFlag':
        setFlag(ctx.state, step.flag, step.value ?? true);
        break;
      case 'setVar':
        setVar(ctx.state, step.variable, Number(step.value) || 0);
        break;
      case 'unlockLore':
        unlockLore(ctx.state, step.loreId);
        break;
      case 'setQuest':
        setQuest(ctx.state, step.questId, step.status === 'complete' ? 'complete' : 'active');
        break;
      case 'startBattle': {
        battleResult = await ctx.startBattle(step.encounterId);
        if (aborted()) return;
        if (battleResult !== 'victory') return;
        break;
      }
      case 'openShop':
        await ctx.openShop(step.shopId);
        break;
      case 'openInn':
        await ctx.openInn(step.innId);
        break;
      case 'healParty':
        if (ctx.healParty) ctx.healParty();
        else healParty(ctx.db, ctx.state);
        ctx.toast?.('The party is fully rested.');
        break;
      case 'warp':
        if (ctx.warp) await ctx.warp(step.mapId, Number(step.x) || 0, Number(step.y) || 0, step.direction);
        break;
      case 'if': {
        const ok = evalCondition(step.cond, ctx.state, condCtx());
        await runScript(ok ? step.then : step.else, ctx);
        if (aborted()) return;
        break;
      }
      case 'choice': {
        if (!ctx.choose) break;
        const rawOptions: EventChoiceOption[] = Array.isArray(step.options) ? step.options : [];
        const visible = rawOptions.filter((o) => evalCondition(o.condition, ctx.state, condCtx()));
        if (!visible.length) break;
        const idx = await ctx.choose(step.prompt || 'Choose.', visible.map((o) => ({ text: o.text, condition: o.condition })));
        if (aborted()) return;
        if (idx >= 0 && idx < visible.length) {
          await runScript(visible[idx].then, ctx);
          if (aborted()) return;
        }
        break;
      }
      case 'toast':
        ctx.toast?.(String(step.text || ''));
        break;
      case 'end':
        return;
      default:
        throw new Error(`Unknown script op: ${step.op}`);
    }
  }
}

export async function runScene(sceneId: string, ctx: EventContext): Promise<boolean> {
  const scene = ctx.db.story.scenes.find((s) => s.id === sceneId);
  if (!scene) return false;
  await runScript(scene.event || [], ctx);
  return true;
}
