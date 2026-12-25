/**
 * Starter combat module. Copy this folder to public/combat/<your-id>/ (or zip the
 * three files and import them in the editor's Combat page), then change the id in
 * manifest.json and make the rules your own.
 *
 * Rules for every module:
 * - Pure ES module, no imports, no DOM, no fetch, no save file, no map, no Math.random.
 * - Every random roll comes from input.random() (0..1) in the order you call it.
 * - Same input must always give the same output (it also runs on the game server).
 * - All tunable numbers belong in rules.json, not in this file.
 * - manifest id, name, version and rules are attached by the loader; module.js only
 *   needs to export the functions below.
 *
 * See docs/COMBAT_MODULES.md for the full contract and every input/output field.
 */

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

export default {
  /** Turn order for one round. Return unit keys, first actor first. */
  turnOrder(input) {
    // input = { rules, units: [{ key, side, spd, baseSpd, tie, alive }] }
    return input.units
      .filter((u) => u.alive)
      .slice()
      .sort((a, b) => (b.spd !== a.spd ? b.spd - a.spd : a.tie - b.tie))
      .map((u) => u.key);
  },

  /** Element multiplier: elements[attackElement][targetElement], default 1. */
  affinity(input) {
    // input = { rules, attackElement, targetElement, targetAffinities }
    if (!input.attackElement) return 1;
    if (input.targetAffinities) {
      const v = Number(input.targetAffinities[input.attackElement]);
      return Number.isFinite(v) && v > 0 ? v : 1;
    }
    const row = input.rules.elements && input.rules.elements[input.attackElement];
    const v = row && input.targetElement ? Number(row[input.targetElement]) : undefined;
    return Number.isFinite(v) && v > 0 ? v : 1;
  },

  /** Damage for one hit. Return an integer >= rules.damage.minDamage. */
  damage(input) {
    // input = { rules, atk, power, def, variance, affinity, defend, ward, crit }
    const r = input.rules.damage;
    const min = r.minDamage;
    const variance = typeof input.variance === 'number' ? input.variance : 1;
    const affinity = typeof input.affinity === 'number' ? input.affinity : 1;
    let value = Math.max(min, Math.floor(input.atk * ((input.power * r.atkWeight) / r.powerDivisor) - input.def * r.defWeight));
    value = Math.max(min, Math.floor(value * variance * affinity));
    if (input.crit) value = Math.max(min, Math.floor(value * (input.rules.crit.multiplier || 1)));
    if (input.defend) value = Math.max(min, Math.floor(value * r.defendMultiplier));
    if (input.ward) value = Math.max(min, Math.floor(value * r.wardMultiplier));
    return Math.max(min, value);
  },

  /** Healing before the max HP cap. Return an integer >= rules.heal.minHeal. */
  heal(input) {
    // input = { rules, power, level }
    const h = input.rules.heal;
    return Math.max(h.minHeal, Math.floor(input.power + input.level * h.levelScale));
  },

  /**
   * Spirit charge change, Set/Standby toggle or summon release on plain spirit slots.
   * input = { rules, op: 'charge' | 'release' | 'toggle', slots, spiritId?, element?, amount?, cost?, recoveryTurns? }
   * Return { ok, slots, affected, reason? }. With rules.spirit.enabled false, refuse (ok: false).
   */
  spirit(input) {
    const r = input.rules.spirit;
    const slots = (input.slots || []).map((s) => ({ ...s }));
    if (!r.enabled) return { ok: false, slots, affected: [], reason: 'Spirits are disabled by this combat module.' };
    if (input.op === 'charge') {
      const amount = typeof input.amount === 'number' ? input.amount : r.chargePerStrike;
      const affected = [];
      for (const slot of slots) {
        if (slot.mode !== 'standby' || !input.element || slot.element !== input.element) continue;
        slot.charge = (slot.charge || 0) + Math.max(0, amount);
        affected.push(slot.id);
      }
      return { ok: true, slots, affected };
    }
    if (input.op === 'toggle') {
      const slot = slots.find((s) => s.id === input.spiritId);
      if (!slot) return { ok: false, slots, affected: [], reason: 'That Aetherling is not in the battle.' };
      if (slot.mode === 'recovery') return { ok: false, slots, affected: [], reason: 'still recovering' };
      slot.mode = slot.mode === 'set' ? 'standby' : 'set';
      return { ok: true, slots, affected: [slot.id] };
    }
    if (input.op === 'release') {
      const cost = Math.max(1, typeof input.cost === 'number' ? input.cost : r.summonCost);
      const candidates = slots.filter((s) => s.mode === 'standby' && s.element === input.element);
      if (candidates.length < cost) return { ok: false, slots, affected: [], reason: 'not enough Standby spirits' };
      const consumed = candidates.slice(0, cost);
      const recovery = typeof input.recoveryTurns === 'number' ? input.recoveryTurns : r.recoveryTurns;
      for (const slot of consumed) {
        slot.mode = 'recovery';
        slot.recoveryTurns = recovery;
        slot.charge = 0;
      }
      return { ok: true, slots, affected: consumed.map((s) => s.id) };
    }
    return { ok: false, slots, affected: [], reason: 'Unknown spirit operation.' };
  },

  /** Enemy target choice. Return a candidate key or null. */
  chooseTarget(input) {
    // input = { rules, actorKey, candidates: [{ key, hp, maxHp, alive }], targeting, random }
    const alive = input.candidates.filter((c) => c.alive !== false);
    if (!alive.length) return null;
    if (input.targeting === 'lowest') {
      return alive.slice().sort((a, b) => a.hp / Math.max(1, a.maxHp) - b.hp / Math.max(1, b.maxHp))[0].key;
    }
    if (input.targeting === 'first') return alive[0].key;
    const idx = Math.floor(input.random() * alive.length) % alive.length;
    return alive[idx].key;
  },

  /** Win or lose check. */
  checkOutcome(input) {
    // input = { rules, mode: 'battle' | 'duel', units, order }
    // Returns { status: 'ongoing' | 'victory' | 'defeat', winnerKeys, loserKeys }.
    const list = input.order.map((k) => input.units[k]).filter(Boolean);
    if (input.mode === 'duel') {
      const dead = list.filter((u) => u.hp <= 0 || u.alive === false);
      const alive = list.filter((u) => u.hp > 0 && u.alive !== false);
      if (!dead.length) return { status: 'ongoing', winnerKeys: [], loserKeys: [] };
      if (!alive.length) return { status: 'defeat', winnerKeys: [], loserKeys: dead.map((u) => u.key) };
      return { status: 'victory', winnerKeys: alive.map((u) => u.key), loserKeys: dead.map((u) => u.key) };
    }
    const party = list.filter((u) => u.side === 'party');
    const enemies = list.filter((u) => u.side === 'enemy');
    const partyAlive = party.some((u) => u.hp > 0 && u.alive !== false);
    const enemiesAlive = enemies.some((u) => u.hp > 0 && u.alive !== false);
    if (!partyAlive) return { status: 'defeat', winnerKeys: enemies.map((u) => u.key), loserKeys: party.map((u) => u.key) };
    if (!enemiesAlive) return { status: 'victory', winnerKeys: party.map((u) => u.key), loserKeys: enemies.map((u) => u.key) };
    return { status: 'ongoing', winnerKeys: [], loserKeys: [] };
  },

  /**
   * Resolve one action into events. Mutate state.units (hp, pp, buffs, items,
   * defending, alive) and state.inventory/spirits in place, then return
   * { events, outcome? }. outcome is needed for a duel knockout or a flee;
   * the engine calls checkOutcome() after each action for win/lose in battles.
   *
   * input = { rules, actorKey, action, state, defs, random }
   * action.type: attack | ability | item | tool | defend | flee | spirit | summon | move | invalid
   */
  resolveAction(input) {
    const api = this; // lets helpers call api.damage / api.heal / api.affinity / api.spirit
    const { rules, state, actorKey, action, defs, random } = input;
    const mode = state.mode;
    const events = [];
    const out = { events };
    const actor = state.units[actorKey];
    if (!actor) return out;
    const push = (text, type, extra) => events.push(Object.assign({ text, type }, extra || {}));

    const live = () => state.order.map((k) => state.units[k]).filter(Boolean);
    const aliveSide = (side) => live().filter((u) => u.side === side && u.hp > 0 && u.alive !== false);
    const targetFor = (wanted) => {
      const candidates = mode === 'duel'
        ? live().filter((x) => x.key !== actor.key && x.hp > 0 && x.alive !== false)
        : aliveSide(actor.side === 'party' ? 'enemy' : 'party');
      return (wanted && candidates.find((c) => c.key === wanted)) || candidates[0] || null;
    };
    const allyFor = (wanted) => {
      const candidates = mode === 'duel' ? [actor] : live().filter((x) => x.side === actor.side);
      return (wanted && candidates.find((c) => c.key === wanted && c.hp > 0)) || actor;
    };

    const strike = (source, target, power, element) => {
      if (!target) return undefined;
      const chance = rules.crit ? rules.crit.chance : 0;
      const crit = chance > 0 && random() < chance;
      const span = Number((rules.damage.varianceMax - rules.damage.varianceMin).toFixed(12));
      const variance = rules.damage.varianceMin + random() * span;
      const aff = api.affinity({
        rules, attackElement: element, targetElement: target.element,
        targetAffinities: mode === 'battle' && target.side === 'enemy' ? target.affinities : undefined,
      });
      const dmg = api.damage({
        rules, atk: source.atk, power, def: target.def, variance, affinity: aff,
        defend: Boolean(target.defending),
        ward: mode === 'battle' && target.side === 'enemy' ? Boolean(target.ward) : false,
        crit,
      });
      target.hp = Math.max(0, target.hp - dmg);
      if (target.hp <= 0) {
        if (mode === 'duel') target.hp = 0;
        else target.alive = false;
      }
      if (mode === 'duel') {
        push(`${target.name} takes ${dmg} damage.`, 'damage', { target: target.key, source: source.key, amount: dmg });
        if (target.hp <= 0) {
          push(`${target.name} falls!`, 'system', { big: true, target: target.key, source: source.key });
          return { status: 'defeat', winnerKey: source.key, loserKey: target.key, winnerKeys: [source.key], loserKeys: [target.key] };
        }
        return undefined;
      }
      push(`${target.name} takes ${dmg} damage.`, 'damage', { target: target.key, amount: dmg });
      if (target.hp <= 0) push(`${target.name} falls!`, 'damage', { target: target.key });
      return undefined;
    };

    const basicAttack = () => {
      const target = targetFor(action.target);
      if (!target) return;
      if (mode === 'duel') push(`${actor.name} attacks ${target.name}!`, 'info', { source: actor.key, target: target.key });
      else if (actor.side === 'enemy') push(`${actor.name} attacks ${target.name}!`, 'enemy', { source: actor.key });
      else push(`${actor.name} attacks ${target.name}!`, 'info');
      return strike(actor, target, 100, undefined);
    };

    if (action.type === 'invalid') {
      push(`${actor.name} hesitates and loses the turn.`, 'info');
      return out;
    }
    if (action.type === 'attack') {
      const o = basicAttack();
      if (o) out.outcome = o;
      return out;
    }
    if (action.type === 'defend') {
      push(`${actor.name} braces for impact.`, 'defend');
      return out;
    }

    if (action.type === 'ability') {
      const def = defs.abilities && defs.abilities[action.abilityId];
      if (!def) {
        push(`${actor.name} does not know that ability.`, 'info');
        return out;
      }
      if (mode === 'battle') {
        const known = !actor.abilities || actor.abilities.includes(action.abilityId);
        if (!known || actor.pp < (def.ppCost || 0)) {
          push(`${actor.name} does not have enough PP for ${def.name}!`, 'info');
          const o = basicAttack();
          if (o) out.outcome = o;
          return out;
        }
        actor.pp = Math.max(0, actor.pp - (def.ppCost || 0));
        push(`${actor.name} casts ${def.name}!`, 'info');
      } else {
        actor.pp = Math.max(0, actor.pp - (def.ppCost || 0));
        push(`${actor.name} uses ${def.name}!`, 'info', { source: actor.key });
      }
      if (def.kind === 'damage') {
        const targets = def.target === 'all-enemies' && mode === 'battle'
          ? aliveSide(actor.side === 'party' ? 'enemy' : 'party')
          : [targetFor(action.target)].filter(Boolean);
        for (const target of targets) {
          const o = strike(actor, target, def.power == null ? 100 : def.power, def.element);
          if (o) out.outcome = o;
        }
      } else if (def.kind === 'heal') {
        const amount = api.heal({ rules, power: def.power == null ? 0 : def.power, level: actor.level });
        const targets = def.target === 'all-allies' && mode === 'battle'
          ? live().filter((x) => x.side === actor.side && x.hp > 0)
          : [mode === 'duel' ? actor : allyFor(action.target)];
        for (const target of targets) {
          const healed = Math.min(target.maxHp - target.hp, Math.max(0, amount));
          target.hp += healed;
          push(`${target.name} recovers ${healed} HP.`, 'heal', { target: target.key, amount: healed });
        }
      } else if (def.kind === 'buff') {
        const stat = def.stat || 'atk';
        const cur = (actor.buffs ||= {})[stat];
        actor.buffs[stat] = {
          amount: Math.min(rules.heal.maxBuffStacks, (cur ? cur.amount : 0) + (def.amount == null ? 1 : def.amount)),
          turns: def.duration == null ? rules.heal.defaultBuffTurns : def.duration,
        };
        push(`${actor.name}'s ${stat.toUpperCase()} rises!`, 'buff', { target: actor.key });
      } else {
        push('Nothing happens.', 'info');
      }
      return out;
    }

    if (action.type === 'item') {
      const def = defs.items && defs.items[action.itemId];
      if (!def) return out;
      const eff = def.effect || {};
      if (mode === 'duel') {
        const count = (actor.items && actor.items[def.id]) || 0;
        if (count <= 0) {
          push(`${actor.name} has no ${def.name} left.`, 'info', { target: actor.key });
          return out;
        }
        if (count <= 1) delete actor.items[def.id];
        else actor.items[def.id] = count - 1;
      } else {
        const inv = state.inventory || (state.inventory = {});
        const count = inv[action.itemId] || 0;
        if (count <= 0 || !def.usableInBattle) {
          push(`${actor.name} cannot use the ${def.name} now.`, 'info');
          return out;
        }
        inv[action.itemId] = count - 1;
        if (inv[action.itemId] <= 0) delete inv[action.itemId];
      }
      const target = mode === 'duel' ? actor : allyFor(action.target);
      if (eff.healHp) target.hp = Math.min(target.maxHp, target.hp + eff.healHp);
      if (eff.healPp) target.pp = Math.min(target.maxPp, target.pp + eff.healPp);
      if (eff.revive && target.hp <= 0) target.hp = Math.max(1, Math.floor(target.maxHp * eff.revive));
      push(`${actor.name} uses ${def.name}.`, 'heal', { target: target.key });
      return out;
    }

    if (action.type === 'tool') {
      const def = defs.tools && defs.tools[action.toolId];
      if (!def || !(state.tools && state.tools[action.toolId]) || !def.battle || def.battle.kind !== 'damage') {
        push(`${actor.name} has no use for that tool in battle.`, 'info');
        return out;
      }
      push(`${actor.name} uses the ${def.name}!`, 'tool');
      const targets = def.battle.target === 'all-enemies'
        ? aliveSide(actor.side === 'party' ? 'enemy' : 'party')
        : [targetFor(action.target)].filter(Boolean);
      for (const target of targets) strike(actor, target, def.battle.power == null ? 100 : def.battle.power, def.battle.element);
      return out;
    }

    if (action.type === 'flee') {
      const r = rules.flee;
      if (mode === 'duel') {
        const other = targetFor(action.target);
        if (!other) return out;
        const chance = clamp(r.base + (actor.spd - other.spd) * r.speedStep, r.min, r.max);
        if (random() < chance) {
          push(`${actor.name} escapes the duel!`, 'flee', { big: true, source: actor.key });
          out.outcome = { status: 'fled', fledKey: actor.key, winnerKey: other.key, winnerKeys: [other.key], loserKeys: [actor.key] };
        } else {
          push(`${actor.name} tries to flee, but ${other.name} blocks the way!`, 'flee', { source: actor.key });
        }
        return out;
      }
      if (!state.canFlee) {
        push(`${actor.name} tries to flee, but there is no escape from this foe!`, 'flee');
        return out;
      }
      const party = aliveSide('party');
      const foes = aliveSide('enemy');
      const partySpd = party.reduce((s, m) => s + m.spd, 0) / Math.max(1, party.length);
      const foeSpd = foes.reduce((s, e) => s + e.spd, 0) / Math.max(1, foes.length);
      const chance = clamp(r.base + (partySpd - foeSpd) * r.speedStep, r.min, r.max);
      if (random() < chance) {
        push(`${actor.name} leads the party away!`, 'flee');
        out.outcome = { status: 'fled', winnerKeys: party.map((m) => m.key), loserKeys: foes.map((e) => e.key) };
      } else {
        push(`${actor.name} tries to flee, but the enemy cuts off the path!`, 'flee');
      }
      return out;
    }

    if (action.type === 'spirit') {
      const spirits = state.spirits || {};
      if (!spirits[action.spiritId]) {
        push('That Aetherling is not bound to the party.', 'info');
        return out;
      }
      const slots = Object.keys(spirits).map((id) => ({ ...spirits[id], id, element: spirits[id].element || '' }));
      const res = api.spirit({ rules, op: 'toggle', slots, spiritId: action.spiritId });
      if (!res.ok) {
        push(res.reason || 'That Aetherling cannot change stance.', 'info');
        return out;
      }
      for (const s of res.slots) if (spirits[s.id]) spirits[s.id].mode = s.mode;
      push(`${actor.name} changes ${action.spiritId} stance.`, 'spirit');
      return out;
    }

    if (action.type === 'summon') {
      const summon = defs.summons && defs.summons[action.summonId];
      if (!summon) {
        push('Nothing answers the call.', 'info');
        return out;
      }
      const spirits = state.spirits || {};
      const slots = Object.keys(spirits).map((id) => ({
        ...spirits[id], id, element: spirits[id].element || (defs.spirits && defs.spirits[id] ? defs.spirits[id].element : ''),
      }));
      const res = api.spirit({
        rules, op: 'release', slots, element: summon.element,
        cost: summon.cost == null ? undefined : summon.cost,
        recoveryTurns: summon.recoveryTurns == null ? undefined : summon.recoveryTurns,
      });
      if (!res.ok) {
        push(`${actor.name} calls for ${summon.name}, but there are not enough Standby ${summon.element} Aetherlings.`, 'info');
        return out;
      }
      for (const s of res.slots) {
        const liveSlot = spirits[s.id];
        if (!liveSlot) continue;
        liveSlot.mode = s.mode;
        if (s.recoveryTurns !== undefined) liveSlot.recoveryTurns = s.recoveryTurns;
      }
      push(`${actor.name} summons ${summon.name}!`, 'summon', { big: true });
      for (const target of aliveSide(actor.side === 'party' ? 'enemy' : 'party')) {
        strike(actor, target, summon.power, summon.element);
      }
      return out;
    }

    if (action.type === 'move') {
      if (action.moveId === 'defend') {
        push(`${actor.name} guards its weak point.`, 'defend');
        return out;
      }
      const move = defs.moves && defs.moves[action.moveId];
      if (!move) return out;
      if (move.kind === 'heal') {
        const before = actor.hp;
        actor.hp = Math.min(actor.maxHp, actor.hp + api.heal({ rules, power: move.power == null ? 0 : move.power, level: actor.level }));
        push(`${actor.name} uses ${move.name} and recovers ${actor.hp - before} HP.`, 'heal', { target: actor.key });
        return out;
      }
      const targets = move.target === 'all'
        ? aliveSide(actor.side === 'party' ? 'enemy' : 'party')
        : [targetFor(action.target)].filter(Boolean);
      if (!targets.length) return out;
      push(move.target === 'all' ? `${actor.name} uses ${move.name}!` : `${actor.name} uses ${move.name} on ${targets[0].name}!`, 'enemy', { source: actor.key });
      for (const target of targets) strike(actor, target, move.power == null ? 100 : move.power, move.element);
      return out;
    }

    push(`${actor.name} hesitates.`, 'info');
    return out;
  },
};
