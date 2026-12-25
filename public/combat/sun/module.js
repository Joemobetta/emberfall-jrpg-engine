/**
 * Sun combat module: Golden Sun style rules.
 *
 * Self-contained ES module. No imports, no DOM, no network, no storage, no Math.random.
 * Every roll comes from the `random` function supplied by the caller (0..1).
 * Tunable numbers live in rules.json; manifest data lives in manifest.json.
 */

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function liveUnits(state) {
  return state.order.map((key) => state.units[key]).filter(Boolean);
}

function aliveOnSide(state, side) {
  return liveUnits(state).filter((u) => u.side === side && u.hp > 0 && u.alive !== false);
}

function addBuff(rules, target, stat, amount, duration) {
  const bucket = (target.buffs ||= {});
  const cur = bucket[stat];
  const stacks = Math.min(rules.heal.maxBuffStacks, (cur ? cur.amount : 0) + (amount == null ? 1 : amount));
  bucket[stat] = { amount: stacks, turns: duration == null ? rules.heal.defaultBuffTurns : duration };
}

const STAT_LABEL = { atk: 'Attack', def: 'Defense', spd: 'Speed' };

export default {
  /** Turn order: highest speed first; equal speeds break in side/seat order (tie). */
  turnOrder(input) {
    const { units } = input;
    return units
      .filter((u) => u.alive)
      .slice()
      .sort((a, b) => (b.spd !== a.spd ? b.spd - a.spd : a.tie - b.tie))
      .map((u) => u.key);
  },

  /** Element multiplier. Enemy targetAffinities override the chart; otherwise use the chart. */
  affinity(input) {
    const { rules, attackElement, targetElement, targetAffinities } = input;
    if (!attackElement) return 1;
    if (targetAffinities && Object.prototype.hasOwnProperty.call(targetAffinities, attackElement)) {
      const v = Number(targetAffinities[attackElement]);
      return Number.isFinite(v) && v > 0 ? v : 1;
    }
    if (targetAffinities) return 1;
    const row = rules.elements && rules.elements[attackElement];
    const v = row && targetElement ? Number(row[targetElement]) : undefined;
    return Number.isFinite(v) && v > 0 ? v : 1;
  },

  /** floor(ATK * power * atkWeight / powerDivisor - DEF * defWeight), then variance, affinity, crit, defend, ward. */
  damage(input) {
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

  /** Ability heal before the max HP cap: max(minHeal, floor(power + level * levelScale)). */
  heal(input) {
    const h = input.rules.heal;
    return Math.max(h.minHeal, Math.floor(input.power + input.level * h.levelScale));
  },

  /** Target choice for enemy AI: random / lowest HP ratio / first alive. */
  chooseTarget(input) {
    const alive = input.candidates.filter((c) => c.alive !== false);
    if (!alive.length) return null;
    if (input.targeting === 'lowest') {
      return alive.slice().sort((a, b) => a.hp / Math.max(1, a.maxHp) - b.hp / Math.max(1, b.maxHp))[0].key;
    }
    if (input.targeting === 'first') return alive[0].key;
    const idx = Math.floor(input.random() * alive.length) % alive.length;
    return alive[idx].key;
  },

  /** Win or lose: all enemies down = victory, all party down = defeat; duel = last leader standing. */
  checkOutcome(input) {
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
   * Spirit charge / toggle / summon release on plain spirit slots.
   * Enabled by rules.spirit.enabled. Set <-> Standby toggles by hand; release consumes
   * Standby spirits of the summon's element into Recovery.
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
      if (!slot) return { ok: false, slots, affected: [], reason: 'That Aetherling is not bound to the party.' };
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

  /** Resolve exactly one action into events. Mutates plain state.units/inventory/spirits. */
  resolveAction(input) {
    const api = this;
    const { rules, state, actorKey, action, defs, random } = input;
    const mode = state.mode;
    const events = [];
    const out = { events };
    const actor = state.units[actorKey];
    if (!actor) return out;
    const push = (text, type, extra) => events.push(Object.assign({ text, type }, extra || {}));

    function aliveEnemiesOf(u) {
      if (mode === 'duel') return liveUnits(state).filter((x) => x.key !== u.key && x.hp > 0 && x.alive !== false);
      const side = u.side === 'party' ? 'enemy' : 'party';
      return aliveOnSide(state, side);
    }
    function aliveAlliesOf(u) {
      if (mode === 'duel') return u.hp > 0 && u.alive !== false ? [u] : [];
      return aliveOnSide(state, u.side);
    }
    function findTarget(u, wantedKey) {
      const candidates = aliveEnemiesOf(u);
      if (wantedKey) {
        const found = candidates.find((c) => c.key === wantedKey);
        if (found) return found;
      }
      return candidates[0] || null;
    }
    function findAlly(u, wantedKey) {
      const candidates = mode === 'duel' ? [u] : liveUnits(state).filter((x) => x.side === u.side);
      if (wantedKey) {
        const found = candidates.find((c) => c.key === wantedKey && c.hp > 0);
        if (found) return found;
      }
      return u;
    }
    function rollCrit() {
      const chance = rules.crit ? rules.crit.chance : 0;
      return chance > 0 && random() < chance;
    }
    function strike(source, target, power, element) {
      if (!target) return undefined;
      const crit = rollCrit();
      const span = Number((rules.damage.varianceMax - rules.damage.varianceMin).toFixed(12));
      const variance = rules.damage.varianceMin + random() * span;
      const aff = api.affinity({
        rules,
        attackElement: element,
        targetElement: target.element,
        targetAffinities: mode === 'battle' && target.side === 'enemy' ? target.affinities : undefined,
      });
      const dmg = api.damage({
        rules,
        atk: source.atk,
        power,
        def: target.def,
        variance,
        affinity: aff,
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
        let text = `${target.name} takes ${dmg} damage`;
        if (aff > 1) text += ' — elemental weakness!';
        if (target.defending) text += ' (Defending halved the hit)';
        text += '.';
        push(text, 'damage', { target: target.key, source: source.key, amount: dmg });
        if (target.hp <= 0) {
          push(`${target.name} falls!`, 'system', { big: true, target: target.key, source: source.key });
          return { status: 'defeat', winnerKey: source.key, loserKey: target.key, winnerKeys: [source.key], loserKeys: [target.key] };
        }
        return undefined;
      }
      const defendNote = target.side === 'party' && target.defending ? ' (defending)' : '';
      const wardNote = target.side === 'enemy' && target.ward ? ' The Gloom Ward absorbs most of the blow.' : '';
      push(`${target.name} takes ${dmg} damage.${defendNote}${wardNote}`, 'damage', { target: target.key, amount: dmg });
      if (target.hp <= 0 && target.alive === false) push(`${target.name} falls!`, 'damage', { target: target.key });
      return undefined;
    }

    function basicAttack() {
      const target = findTarget(actor, action.target);
      if (!target) return undefined;
      if (mode === 'duel') {
        push(`${actor.name} attacks ${target.name}!`, 'info', { source: actor.key, target: target.key });
      } else if (actor.side === 'enemy') {
        push(`${actor.name} attacks ${target.name}!`, 'enemy', { source: actor.key });
      } else {
        push(`${actor.name} attacks ${target.name}!`, 'info');
      }
      return strike.call(api, actor, target, 100, undefined);
    }

    if (action.type === 'invalid') {
      push(`${actor.name} hesitates and loses the turn.`, 'info', mode === 'duel' ? { target: actor.key } : {});
      return out;
    }

    if (action.type === 'attack') {
      const outcome = basicAttack.call(api);
      if (outcome) out.outcome = outcome;
      return out;
    }

    if (action.type === 'defend') {
      if (mode === 'duel') push(`${actor.name} braces for impact.`, 'defend', { target: actor.key });
      else push(`${actor.name} braces for impact.`, 'defend');
      return out;
    }

    if (action.type === 'ability') {
      const def = defs.abilities && defs.abilities[action.abilityId];
      if (mode === 'duel') {
        if (!def) return out;
        actor.pp = Math.max(0, actor.pp - (def.ppCost || 0));
        const target = findTarget(actor, action.target);
        push(`${actor.name} uses ${def.name}!`, 'info', { source: actor.key, target: target ? target.key : undefined });
        if (def.kind === 'damage') {
          if (!target) return out;
          const outcome = strike.call(api, actor, target, def.power == null ? 100 : def.power, def.element);
          if (outcome) out.outcome = outcome;
        } else if (def.kind === 'heal') {
          const amount = api.heal({ rules, power: def.power == null ? 0 : def.power, level: actor.level });
          const healed = Math.min(actor.maxHp - actor.hp, amount);
          actor.hp += healed;
          push(`${actor.name} recovers ${healed} HP.`, 'heal', { target: actor.key, amount: healed });
        } else if (def.kind === 'buff') {
          const stat = def.stat === 'def' || def.stat === 'spd' ? def.stat : 'atk';
          addBuff(rules, actor, stat, def.amount == null ? 1 : def.amount, def.duration == null ? undefined : def.duration);
          push(`${actor.name}'s ${STAT_LABEL[stat]} rises!`, 'buff', { target: actor.key });
        } else {
          push(`${def.name} does nothing in a duel.`, 'info', { target: actor.key });
        }
        return out;
      }

      const known = !actor.abilities || actor.abilities.includes(action.abilityId);
      if (!def || !known) {
        push(`${actor.name} does not know that ability.`, 'info');
        const outcome = basicAttack.call(api);
        if (outcome) out.outcome = outcome;
        return out;
      }
      if (actor.pp < (def.ppCost || 0)) {
        push(`${actor.name} does not have enough PP for ${def.name}!`, 'info');
        const outcome = basicAttack.call(api);
        if (outcome) out.outcome = outcome;
        return out;
      }
      actor.pp = Math.max(0, actor.pp - (def.ppCost || 0));
      push(`${actor.name} casts ${def.name}!`, 'info');
      if (def.kind === 'damage') {
        const targets = def.target === 'all-enemies' ? aliveEnemiesOf(actor) : [findTarget(actor, action.target)].filter(Boolean);
        for (const target of targets) strike.call(api, actor, target, def.power == null ? 100 : def.power, def.element);
        return out;
      }
      if (def.kind === 'heal') {
        const amount = api.heal({ rules, power: def.power == null ? 0 : def.power, level: actor.level });
        const targets = def.target === 'all-allies'
          ? aliveAlliesOf(actor)
          : [(() => {
              const wanted = action.target && state.units[action.target];
              if (wanted && wanted.side === actor.side && wanted.hp > 0) return wanted;
              return actor;
            })()];
        for (const target of targets) {
          const healed = Math.min(target.maxHp - target.hp, Math.max(0, amount));
          target.hp += healed;
          push(`${target.name} recovers ${healed} HP.`, 'heal', { target: target.key, amount: healed });
        }
        return out;
      }
      if (def.kind === 'buff') {
        const stat = def.stat || 'atk';
        let targets;
        if (def.target === 'all-allies') targets = aliveAlliesOf(actor);
        else if (def.target === 'self') targets = [actor];
        else targets = [findAlly(actor, action.target)];
        for (const target of targets) {
          addBuff(rules, target, stat, def.amount == null ? 1 : def.amount, def.duration);
          push(`${target.name}'s ${stat.toUpperCase()} rises!`, 'buff', { target: target.key });
        }
        return out;
      }
      push('Nothing happens.', 'info');
      return out;
    }

    if (action.type === 'item') {
      if (mode === 'duel') {
        const def = defs.items && defs.items[action.itemId];
        if (!def) return out;
        const eff = def.effect || {};
        const hasHeal = (typeof eff.healHp === 'number' && eff.healHp > 0) || (typeof eff.healPp === 'number' && eff.healPp > 0);
        if (!hasHeal) return out;
        const count = (actor.items && actor.items[def.id]) || 0;
        if (count <= 0) {
          push(`${actor.name} has no ${def.name} left.`, 'info', { target: actor.key });
          return out;
        }
        if (count <= 1) delete actor.items[def.id];
        else actor.items[def.id] = count - 1;
        const parts = [];
        let healedAmount = 0;
        if (typeof eff.healHp === 'number' && eff.healHp > 0) {
          const healed = Math.min(actor.maxHp - actor.hp, eff.healHp);
          actor.hp += healed;
          healedAmount += healed;
          parts.push(`${healed} HP`);
        }
        if (typeof eff.healPp === 'number' && eff.healPp > 0) {
          const healed = Math.min(actor.maxPp - actor.pp, eff.healPp);
          actor.pp += healed;
          parts.push(`${healed} PP`);
        }
        push(`${actor.name} uses ${def.name} and recovers ${parts.join(' and ')}.`, 'item', { target: actor.key, amount: healedAmount });
        return out;
      }

      const item = defs.items && defs.items[action.itemId];
      const inv = state.inventory || (state.inventory = {});
      const count = inv[action.itemId] || 0;
      if (!item || count <= 0) {
        push(`${actor.name} reaches for ${item ? item.name : 'an item'}, but there is none left.`, 'info');
        return out;
      }
      if (!item.usableInBattle) {
        push(`${item.name} cannot be used in battle.`, 'info');
        return out;
      }
      let target = action.target && state.units[action.target];
      if (!target || target.side !== actor.side) target = actor;
      const eff = item.effect || {};
      let used = false;
      const parts = [];
      if (eff.revive) {
        if (target.hp <= 0) {
          target.hp = Math.max(1, Math.floor(target.maxHp * eff.revive));
          if (mode === 'battle' && target.side === 'party') target.alive = true;
          used = true;
          parts.push(`${target.name} is revived!`);
        } else {
          parts.push(`${target.name} is not fallen.`);
        }
      } else if (target.hp <= 0) {
        parts.push(`${target.name} has fallen.`);
      } else {
        if (eff.healHp) {
          const healed = Math.min(target.maxHp - target.hp, Math.max(0, eff.healHp));
          target.hp += healed;
          if (healed > 0) {
            used = true;
            parts.push(`${target.name} recovers ${healed} HP.`);
          }
        }
        if (eff.healPp) {
          const before = target.pp;
          target.pp = Math.min(target.maxPp, target.pp + eff.healPp);
          const gained = target.pp - before;
          if (gained > 0) {
            used = true;
            parts.push(`${target.name} recovers ${gained} PP.`);
          }
        }
        if (!eff.healHp && !eff.healPp) parts.push('Nothing happens.');
      }
      if (!used) {
        push(`${actor.name} considers the ${item.name}, but ${parts.join(' ').toLowerCase() || 'nothing happens.'}`, 'info');
        return out;
      }
      inv[action.itemId] = count - 1;
      if (inv[action.itemId] <= 0) delete inv[action.itemId];
      push(`${actor.name} uses ${item.name}. ${parts.join(' ')}`, 'heal', { target: target.key });
      return out;
    }

    if (action.type === 'tool') {
      const def = defs.tools && defs.tools[action.toolId];
      if (!def || !(state.tools && state.tools[action.toolId])) {
        push(`${actor.name} does not have that tool.`, 'info');
        return out;
      }
      const profile = def.battle;
      if (!profile || profile.kind !== 'damage') {
        push(`${def.name} has no use in battle.`, 'info');
        return out;
      }
      push(`${actor.name} uses the ${def.name}!`, 'tool');
      const targets = profile.target === 'all-enemies' ? aliveEnemiesOf(actor) : [findTarget(actor, action.target)].filter(Boolean);
      for (const target of targets) strike.call(api, actor, target, profile.power == null ? 100 : profile.power, profile.element);
      return out;
    }

    if (action.type === 'flee') {
      const r = rules.flee;
      if (mode === 'duel') {
        const other = findTarget(actor, action.target);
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
      const party = aliveOnSide(state, 'party');
      const foes = aliveOnSide(state, 'enemy');
      const partySpd = party.reduce((s, m) => s + m.spd, 0) / Math.max(1, party.length);
      const enemySpd = foes.reduce((s, e) => s + e.spd, 0) / Math.max(1, foes.length);
      const chance = clamp(r.base + (partySpd - enemySpd) * r.speedStep, r.min, r.max);
      if (random() < chance) {
        push(`${actor.name} leads the party away!`, 'flee');
        out.outcome = { status: 'fled', winnerKeys: party.map((m) => m.key), loserKeys: foes.map((e) => e.key) };
      } else {
        push(`${actor.name} tries to flee, but the enemy cuts off the path!`, 'flee');
      }
      return out;
    }

    if (action.type === 'spirit') {
      const def = defs.spirits && defs.spirits[action.spiritId];
      const spirits = state.spirits || {};
      const slot = spirits[action.spiritId];
      if (!slot || !def) {
        push('That Aetherling is not bound to the party.', 'info');
        return out;
      }
      if (slot.owner && slot.owner !== actor.key) {
        push(`${actor.name} has no bond with ${def.name}.`, 'info');
        return out;
      }
      if (slot.mode === 'recovery') {
        push(`${def.name} is still recovering.`, 'info');
        return out;
      }
      const slots = Object.keys(spirits).map((id) => ({
        ...spirits[id],
        id,
        element: spirits[id].element || (defs.spirits && defs.spirits[id] && defs.spirits[id].element) || '',
      }));
      const res = api.spirit({ rules, op: 'toggle', slots, spiritId: action.spiritId });
      if (!res.ok) {
        push(`${def.name} cannot change stance.`, 'info');
        return out;
      }
      for (const s of res.slots) {
        const live = spirits[s.id];
        if (!live) continue;
        live.mode = s.mode;
        if (s.recoveryTurns !== undefined) live.recoveryTurns = s.recoveryTurns;
        else delete live.recoveryTurns;
        if (s.charge !== undefined) live.charge = s.charge;
        delete s.element;
      }
      const nextMode = spirits[action.spiritId].mode;
      if (nextMode === 'standby') push(`${actor.name} sets ${def.name} to Standby.`, 'spirit');
      else push(`${actor.name} calls ${def.name} back to Set.`, 'spirit');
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
        ...spirits[id],
        id,
        element: spirits[id].element || (defs.spirits && defs.spirits[id] && defs.spirits[id].element) || '',
      }));
      const release = api.spirit({
        rules,
        op: 'release',
        slots,
        element: summon.element,
        cost: summon.cost == null ? undefined : summon.cost,
        recoveryTurns: summon.recoveryTurns == null ? undefined : summon.recoveryTurns,
      });
      if (!release.ok) {
        if (!rules.spirit.enabled) push(`${actor.name} calls for ${summon.name}, but this combat module has no Aetherlings.`, 'info');
        else push(`${actor.name} calls for ${summon.name}, but there are not enough Standby ${summon.element} Aetherlings.`, 'info');
        return out;
      }
      for (const s of release.slots) {
        const live = spirits[s.id];
        if (!live) continue;
        live.mode = s.mode;
        if (s.recoveryTurns !== undefined) live.recoveryTurns = s.recoveryTurns;
        else delete live.recoveryTurns;
        if (s.charge !== undefined) live.charge = s.charge;
      }
      const names = release.affected.map((id) => (defs.spirits && defs.spirits[id] && defs.spirits[id].name) || id).join(', ');
      push(`${actor.name} summons ${summon.name}! ${names} slip into recovery.`, 'summon', { big: true });
      for (const target of aliveEnemiesOf(actor)) {
        strike.call(api, actor, target, summon.power, summon.element);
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
        const amount = api.heal({ rules, power: move.power == null ? 0 : move.power, level: actor.level });
        actor.hp = Math.min(actor.maxHp, actor.hp + amount);
        push(`${actor.name} uses ${move.name} and recovers ${actor.hp - before} HP.`, 'heal', { target: actor.key });
        return out;
      }
      if (move.target === 'all') {
        push(`${actor.name} uses ${move.name}!`, 'enemy', { source: actor.key });
        for (const target of aliveEnemiesOf(actor)) {
          strike.call(api, actor, target, move.power == null ? 100 : move.power, move.element);
        }
        return out;
      }
      const target = findTarget(actor, action.target);
      if (!target) return out;
      push(`${actor.name} uses ${move.name} on ${target.name}!`, 'enemy', { source: actor.key });
      strike.call(api, actor, target, move.power == null ? 100 : move.power, move.element);
      return out;
    }

    if (mode === 'battle') push(`${actor.name} hesitates.`, 'info');
    return out;
  },
};
