'use strict';

// Synthetic histories for differential testing, never data from a real vault.
// Query an entity with no events in every case to catch global-validation drift.
module.exports = function cases() {
    const A = 'problem-math-synthetic', B = 'problem-biology-synthetic', C = 'no.history';
    const all = [];
    const iso = minutes => new Date(Date.UTC(2024, 0, 1, 0, minutes)).toISOString();
    const evidence = i => ({ref: 'Paper Q' + (i + 1), performed_at: iso(i * 10 + 5)});
    function chain(n, entity = A, prefix = 'a') {
        return Array.from({length: n}, (_, i) => ({
            event_id: prefix + i,
            entity_id: entity,
            timestamp: iso((i + 1) * 10),
            event_type: ['study', 'review', 'review', 'practice'][i] || 'verification',
            cycle_ref: i ? prefix + (i - 1) : null,
            schedule_after: {due: '2024-02-29', interval: i, ease: 2.5},
            rating: i < 3 ? 'hard' : 'good',
            ...(i === 3 ? {evidence: evidence(i)} : {}),
            ...(i >= 4 ? {evidence: {...evidence(i), mode: 'isolated'}, duration_minutes: i} : {}),
        }));
    }
    function ordinary(id = 'h', entity = A) {
        return {entity_id: entity, event_id: id, event_type: 'study', timestamp: iso(0), rating: 'easy'};
    }
    function add(name, events, version = 2, ids = [A, B, C]) {
        all.push({name, events, ids, version});
    }
    function change(name, mutate, length = 6) {
        const es = chain(length);
        mutate(es);
        add(name, es);
    }

    for (let n = 0; n <= 7; n++) add('valid-prefix-' + n, chain(n));
    add('valid-long-r5', chain(100));
    add('ordinary-without-cycle', [ordinary(), ordinary('h2', B)]);
    add('late-ordinary-entry', [...chain(6), ordinary()]);
    add('scrambled-order-with-histories', [...chain(7), ordinary(), ...chain(4, B, 'b'), ordinary('h2', B)].reverse());
    add('prototype-like-ids', [...chain(5, 'constructor', 'p'), ordinary('__proto__', 'tostring')], 2,
        ['constructor', 'tostring', C]);
    for (const rating of ['easy', 'good']) {
        for (const pos of [1, 2]) {
            const es = chain(pos + 1);
            es[pos].rating = rating;
            const last = chain(5)[4];
            last.cycle_ref = es[pos].event_id;
            add('fast-r5-' + pos + '-' + rating, [...es, last]);
        }
    }
    for (const version of [0, 1, 2, 3]) {
        add('version-' + version + '-ordinary', [ordinary()], version);
        add('version-' + version + '-flow', chain(2), version);
        add('version-' + version + '-precedence', [...chain(2), ordinary('u', B), ordinary('u', B)], version);
    }
    add('unrelated-duplicate', [...chain(3), ordinary('shared', B), ordinary('shared', 'unqueried')]);
    add('flow-ordinary-collision', [...chain(4), ordinary('a2', B)]);
    change('duplicate-in-flow', es => { es[2].event_id = 'a0'; });
    change('missing-root', es => { es.shift(); });
    change('multiple-roots', es => { es[4].cycle_ref = null; });
    change('missing-previous-id', es => { es[2].cycle_ref = 'absent'; });
    change('previous-ordinary', es => { es[2].cycle_ref = 'h'; es.push(ordinary()); });
    change('previous-other-entity', es => { es[2].cycle_ref = 'b0'; es.push(...chain(3, B, 'b')); });
    change('branch', es => { es[3].cycle_ref = 'a1'; });
    change('disconnected-cycle', es => { es[3].cycle_ref = 'a5'; });
    change('self-reference', es => { es[5].cycle_ref = 'a5'; });
    change('absent-property', es => { delete es[2].cycle_ref; });
    change('explicit-undefined', es => { es[2].cycle_ref = undefined; });
    change('wrong-event-type', es => { es[2].event_type = 'practice'; });
    change('equal-timestamps', es => { es[2].timestamp = es[1].timestamp; });
    change('time-regression', es => { es[2].timestamp = iso(1); });
    change('invalid-timestamp', es => { es[2].timestamp = 'never'; });
    change('missing-receipt', es => { delete es[0].schedule_after; });
    change('invalid-date', es => { es[2].schedule_after.due = '2023-02-29'; });
    change('negative-interval', es => { es[3].schedule_after.interval = -1; });
    change('zero-ease', es => { es[4].schedule_after.ease = 0; });
    change('r3-forbidden-evidence', es => { es[2].evidence = evidence(2); });
    change('r4-missing-evidence', es => { delete es[3].evidence; });
    change('r4-invalid-mode', es => { es[3].evidence.mode = 'mixed'; });
    change('r5-missing-mode', es => { delete es[4].evidence.mode; });
    change('r5-mixed-with-duration', es => { es[4].evidence.mode = 'mixed'; });
    change('r5-valid-mixed', es => { es[4].evidence.mode = 'mixed'; delete es[4].duration_minutes; });
    change('evidence-at-start', es => { es[3].evidence.performed_at = es[2].timestamp; });
    change('evidence-at-end', es => { es[3].evidence.performed_at = es[3].timestamp; });
    change('evidence-after-end', es => { es[3].evidence.performed_at = iso(41); });
    change('duplicate-in-future-round', es => { es[5].evidence = {...es[4].evidence}; });

    // Duplicate checks must include ordinary rows and future events, ignore mode,
    // normalize whitespace and timezone offsets, and remain scoped to one entity.
    for (const [key, ref, date, mode, entity, before] of [
        ['future-ordinary', ' Paper  Q4 ', iso(35), 'mixed', A, false],
        ['earlier-ordinary', 'Paper\nQ4', '2024-01-01T08:35:00+08:00', undefined, A, true],
        ['other-entity', 'Paper Q4', iso(35), 'isolated', B, false],
        ['invalid-ordinary-mode', 'Paper Q4', iso(35), 'bad', A, false],
        ['case-sensitive-ref', 'paper Q4', iso(35), 'mixed', A, true],
        ['different-time', 'Paper Q4', iso(36), 'mixed', A, false],
        ['r5-ordinary', 'Paper\tQ5', iso(45), 'mixed', A, false],
    ]) {
        const row = {...ordinary('history', entity), timestamp: iso(before ? 0 : 100),
            evidence: {ref, performed_at: date, mode}};
        add('evidence-' + key, before ? [row, ...chain(6)] : [...chain(6), row]);
    }

    // Fixed-seed permutation, with at most one perturbation to otherwise valid events.
    let seed = 20261221;
    function rand(max) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor((seed / 4294967296) * max);
    }
    for (let trial = 0; trial < 400; trial++) {
        const es = [...chain(rand(12) + 1), ...chain(rand(8), B, 'b'), ordinary(), ordinary('hb', B)];
        for (let i = es.length - 1; i > 0; i--) {
            const k = rand(i + 1);
            [es[k], es[i]] = [es[i], es[k]];
        }
        const e = es[rand(es.length)], f = es[rand(es.length)];
        switch (rand(17)) {
            case 0: e.cycle_ref = null; break;
            case 1: e.cycle_ref = f.event_id; break;
            case 2: e.event_id = f.event_id; break;
            case 3: delete e.cycle_ref; break;
            case 4: e.timestamp = f.timestamp; break;
            case 5: e.evidence = {...evidence(3), mode: 'isolated'}; break;
            case 6: e.rating = ['again', 'good', 'hard', 'easy', 'bad'][rand(5)]; break;
            case 7: e.entity_id = f.entity_id; break;
            case 8: e.duration_minutes = 0; break;
            case 9: delete e.schedule_after; break;
            case 10: e.event_type = 'verification'; break;
            case 11: e.event_id = ''; break;
            case 12: e.evidence = {ref: ' ', performed_at: iso(5)}; break;
        }
        add('seeded-' + trial, es, trial % 31 === 0 ? 1 : 2);
    }
    return all;
};
