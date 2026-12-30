/* eslint-disable camelcase -- Tests exercise the persisted snake_case event contract. */

import {
    createLearningEvent,
    getLearningEventHistory,
    isRoundEvidence,
    LearningEvent,
    MISTAKE_TYPES,
    validateLearningEventInput,
} from "src/gaokao/learning-event";
import { evidenceIssue } from "src/gaokao/review-flow";

const fixedFactory = {
    createId: () => "123e4567-e89b-42d3-a456-426614174000",
    now: () => new Date("2026-08-08T06:23:16.000Z"),
};

describe("GAOKAO learning events", () => {
    test("generates a UUID event ID and canonical ISO 8601 UTC timestamp", () => {
        const result = createLearningEvent({
            entity_id: "math-calculus-monotonicity",
            event_type: "study",
        });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.event.event_id).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
            );
            expect(new Date(result.event.timestamp).toISOString()).toBe(result.event.timestamp);
        }
    });

    test("produces unique IDs and retries a collision", () => {
        const ids = [
            "123e4567-e89b-42d3-a456-426614174000",
            "123e4567-e89b-42d3-a456-426614174001",
        ];
        const result = createLearningEvent(
            { entity_id: "math-001", event_type: "review", rating: "good" },
            new Set([ids[0]]),
            { ...fixedFactory, createId: () => ids.shift() ?? "" },
        );
        expect(result.ok && result.event.event_id).toBe("123e4567-e89b-42d3-a456-426614174001");
    });

    test("rejects repeated collisions and an invalid clock", () => {
        const collisions = createLearningEvent(
            { entity_id: "math-001", event_type: "study" },
            new Set(["duplicate"]),
            { ...fixedFactory, createId: () => "duplicate" },
        );
        expect(collisions.ok).toBe(false);

        const badClock = createLearningEvent(
            { entity_id: "math-001", event_type: "study" },
            new Set(),
            { ...fixedFactory, now: () => new Date(Number.NaN) },
        );
        expect(badClock.ok).toBe(false);
    });

    test.each(["again", "hard", "good", "easy"] as const)(
        "persists semantic review rating %s",
        (rating) => {
            const result = createLearningEvent(
                { entity_id: "math-001", event_type: "review", rating },
                new Set(),
                fixedFactory,
            );
            expect(result.ok && result.event.rating).toBe(rating);
        },
    );

    test("rejects invalid ratings and event types", () => {
        expect(
            validateLearningEventInput({
                entity_id: "math-001",
                event_type: "review",
                rating: "great" as "good",
            }).map((issue) => issue.code),
        ).toContain("invalid_rating");
        expect(
            validateLearningEventInput({
                entity_id: "math-001",
                event_type: "quiz" as "study",
            }).map((issue) => issue.code),
        ).toContain("invalid_event_type");
    });

    test.each(MISTAKE_TYPES)("persists mistake type %s", (mistakeType) => {
        const result = createLearningEvent(
            { entity_id: "problem-001", event_type: "practice", mistake_type: mistakeType },
            new Set(),
            fixedFactory,
        );
        expect(result.ok && result.event.mistake_type).toBe(mistakeType);
    });

    test("rejects invalid mistake type", () => {
        const issues = validateLearningEventInput({
            entity_id: "problem-001",
            event_type: "practice",
            mistake_type: "X" as "K",
        });
        expect(issues.map((issue) => issue.code)).toContain("invalid_mistake_type");
    });

    test.each([0, 5, 12, 25.5])("persists non-negative duration %p", (duration) => {
        const result = createLearningEvent(
            { entity_id: "math-001", event_type: "study", duration_minutes: duration },
            new Set(),
            fixedFactory,
        );
        expect(result.ok && result.event.duration_minutes).toBe(duration);
    });

    test.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("rejects duration %p", (duration) => {
        const issues = validateLearningEventInput({
            entity_id: "math-001",
            event_type: "study",
            duration_minutes: duration,
        });
        expect(issues.map((issue) => issue.code)).toContain("invalid_duration_minutes");
    });

    test("rejects invalid entity IDs and source paths", () => {
        const issues = validateLearningEventInput({
            entity_id: "Math 001",
            event_type: "study",
            source_path: "",
        });
        expect(issues.map((issue) => issue.code)).toEqual(
            expect.arrayContaining(["invalid_entity_id", "invalid_source_path"]),
        );
    });

    test("returns append history by stable entity ID rather than path", () => {
        const events: LearningEvent[] = [
            {
                event_id: "event-1",
                timestamp: "2026-08-08T06:23:16.000Z",
                entity_id: "math-001",
                event_type: "study",
                source_path: "旧路径.md",
            },
            {
                event_id: "event-2",
                timestamp: "2026-08-08T07:23:16.000Z",
                entity_id: "math-002",
                event_type: "study",
            },
        ];
        const history = getLearningEventHistory(events, "math-001");
        expect(history).toHaveLength(1);
        expect(history[0].source_path).toBe("旧路径.md");
        history[0].source_path = "mutated.md";
        expect(events[0].source_path).toBe("旧路径.md");
    });
});

const valid = { ref: "卷Ⅰ 第2题", performed_at: "2024-02-29T09:00:00+08:00" };
test.each([
    "2023-02-29T09:00Z",
    "1900-02-29T09:00Z",
    "2024-04-31T09:00Z",
    "2024-02-29T24:00Z",
    "2024-02-29T12:60Z",
    "2024-02-29T09:00:60Z",
    "2024-02-29T09:00:00+24:00",
    "2024-02-29T09:00:00-01:60",
    "2024-02-29T09:00:00",
    "2024-02-29Z",
])("invalid local activity %s", (performed_at) => {
    expect(isRoundEvidence({ ...valid, performed_at })).toBe(false);
    expect(isRoundEvidence(valid)).toBe(true);
});
test.each([
    "2000-02-29T23:59Z",
    "2024-02-29T00:00:00+14:00",
    "2024-02-29T23:59:59.999-03:30",
    "2024-02-29T09:00:00.123456Z",
    "2024-02-29 09:00+05:45",
])("valid zoned timestamp %s", (performed_at) => {
    expect(isRoundEvidence({ ...valid, performed_at })).toBe(true);
});
test.each([
    "\u200b",
    " \r\n\t",
    "\u00ad",
    "\u0301",
    "\u200c\u200d",
    "\u2800",
    "\u3164",
    "\u0000\u2066\ufe0f",
])("rejects blank reference %#", (ref) => {
    expect(isRoundEvidence({ ...valid, ref })).toBe(false);
    expect(isRoundEvidence({ ...valid, ref: ref + "题" })).toBe(true);
});

test("same location and instant cannot be reused under a different zone or spacing", () => {
    const prior: LearningEvent = {
        event_id: "prior",
        entity_id: "synthetic",
        event_type: "review",
        timestamp: "2024-02-28T00:00:00Z",
    };
    const history: LearningEvent[] = [
        { ...prior, event_id: "ordinary", event_type: "practice", evidence: valid },
    ];
    const duplicate = { ref: " 卷Ⅰ  第2题 ", performed_at: "2024-02-29T01:00:00Z" };
    const now = "2024-03-01T00:00:00Z";
    expect(evidenceIssue(duplicate, "R4", prior, now, history)).toContain("已有记录");
    expect(
        evidenceIssue({ ...duplicate, ref: "卷Ⅰ 第\u200b2题" }, "R4", prior, now, history),
    ).toContain("已有记录");
    expect(evidenceIssue({ ...duplicate, ref: "卷Ⅰ 第3题" }, "R4", prior, now, history)).toBeNull();
});

test("new activity compares sub-millisecond boundaries without rounding across a zone", () => {
    const prior: LearningEvent = {
        event_id: "prior",
        entity_id: "synthetic",
        event_type: "review",
        timestamp: "2024-02-29T00:00:00.000Z",
    };
    const check = (time: string) =>
        evidenceIssue(
            { ...valid, performed_at: "2024-02-29T" + time + "+08:00" },
            "R4",
            prior,
            "2024-02-29T01:00:00.000Z",
            [],
        );
    expect(check("08:00:00.000001")).toBeNull();
    expect(check("09:00:00.000000")).toBeNull();
    expect(check("09:00:00.000001")).toBeTruthy();
});

test("a history view cannot mutate the underlying activity or schedule receipt", () => {
    const event: LearningEvent = {
        event_id: "prior",
        entity_id: "synthetic",
        event_type: "practice",
        timestamp: "2024-02-29T01:30:00Z",
        schedule_after: { due: "2024-03-01", interval: 1, ease: 240 },
        evidence: { ...valid },
    };
    const [view] = getLearningEventHistory([event], event.entity_id);
    view.schedule_after.interval++;
    view.evidence.ref = "Other";
    expect(event.schedule_after.interval).toBe(1);
    expect(event.evidence).toEqual(valid);
});
