// A quoted command can still be an instruction. Only an operation on its
// wording makes it a specimen. Do not remove anything from the delivered text.
function languageObject(left: string, right: string): boolean {
    const before = left.trimEnd();
    const after = right.trim();
    if (
        /(?:翻译(?:句子|短语)?|\btranslate(?: the (?:phrase|sentence))?)\s*:?$/i.test(before) &&
        /^(?:into \w+)?[.!。]?$/i.test(after)
    )
        return true;
    if (/^(?:翻译|译)[成为]\p{L}+[语文][。.]?$/u.test(after)) return true;

    // Check the grammatical object on either side of the quotation.
    if (
        /\b(?:(?:verb|word|noun|adjective)s? in|read (?:the |this )?(?:sentence|phrase):?)$/i.test(
            before,
        ) &&
        /^[.。?!]?$/.test(after)
    )
        return true;
    const instruction = after.replace(/^[,。.]?\s*(?:and\s+)?/i, "");
    if (
        /^(?:identify|underline|mark|find|count) (?:the )?(?:verbs?|words?|nouns?|adjectives?)[.?!]?$/i.test(
            instruction,
        ) ||
        /^(?:which|what) (?:(?:word|verb|noun|adjective) )?(?:is|functions as) (?:an? |the )?(?:\w+ )?(?:verb|noun|adjective|tense)\?$/i.test(
            instruction,
        )
    )
        return true;
    const object = instruction
        .replace(/^(?:给|将|把)?(?:其中|[这该](?:句话|句子|个词|短语))?[中的]*,?/, "")
        .replace(/^(?:标出|找出|圈出|有几个|有多少|哪个词是)/, "");
    return /^(?:动词|名词|形容词|量词|汉字|单词)(?:加下划线|画上?横?线|是(?:哪一?个|什么))?[。?!]?$/.test(
        object,
    );
}

const quotes = /“[^”\n]+”|‘[^’\n]+’|「[^」\n]+」|"[^"\n]+"|(?<!\w)'[^'\n]+'(?!\w)/g;

// A printed exchange has adjacent turns by different speakers. A single
// title introducing a new task cannot by itself establish this role.
function printedDialogue(text: string): string {
    const heading =
        /\bread (?:the |this )?(?:following )?(?:dialogue|conversation)\b|读[^。!?\n]*对话/i.exec(
            text,
        );
    if (!heading) return text;
    const turn = /(?<![^\s。.!?])([A-Z]\w*|[甲乙丙丁]):[ \t]*[^.!?。:\n]+[。.!?]?[”’」"']?/g;
    const offsets = new Set<number>();
    const speakers = new Set<string>();
    let previous: RegExpExecArray | null = null;
    turn.lastIndex = heading.index + heading[0].length;
    for (let next = turn.exec(text); next; next = turn.exec(text)) {
        // After a pair is established a new title does not inherit a speaker
        // role. Unlabelled intervening instructions also end the exchange.
        const adjacent =
            previous && !text.slice(previous.index + previous[0].length, next.index).trim();
        if (speakers.size && (!speakers.has(next[1]) || !adjacent)) break;
        // Do not take an explicit step or instruction heading for a speaker.
        if (/^(?:then|now|next|instructions?)$/i.test(next[1])) {
            previous = null;
            continue;
        }
        if (previous && adjacent && previous[1] !== next[1]) {
            speakers.add(previous[1]);
            speakers.add(next[1]);
            offsets.add(previous.index);
            offsets.add(next.index);
        }
        previous = next;
    }
    return text.replace(turn, (value: string, _speaker: string, offset: number) =>
        offsets.has(offset) ? "□." : value,
    );
}

// Stop each alternative at a sentence boundary so a subsequent instruction
// still counts. A lone letter or number is not an ordered set of choices.
function instructionText(text: string): string {
    let normalized = text
        .replace(/^[ \t]*[①-⑳]/gm, "")
        .normalize("NFKC")
        .replace(/[*_\p{Default_Ignorable_Code_Point}]/gu, "");
    const choice = /(?<![^\s。.!?;:])\(?([A-H])[.)、]/g;
    const labels = Array.from(normalized.matchAll(choice), ([, key]) => key);
    if (labels.some((key, i) => key === "A" && labels[i + 1] === "B")) {
        normalized = normalized
            .replace(choice, "\n$&")
            .replace(/^\(?[A-H][.)、][^。.!?;\n]+(?:[。.!?;][”’」"']?)?/gm, "□.");
    }
    normalized = printedDialogue(normalized);
    return normalized.replace(quotes, (quote: string, i: number) => {
        const left = normalized.slice(0, i);
        const right = normalized.slice(i + quote.length);
        if (!languageObject(left, right)) return quote;
        return /[。.!?:;,].$/u.test(quote) ? "□." : "□";
    });
}

// Inspect the action and its object in each clause, without enumerating
// the adverbs, repetition counts or introductory instructions before them.
function englishPlayback(clause: string): boolean {
    if (
        /\bwhat\s+you\s+(?:just\s+)?heard\b/i.test(clause) ||
        /\b(?:based on|according to|from)\s+(?:(?:the|this|that|a|an|following|next|short)\s+)*(?:audio|recording|clip|track)\b/i.test(
            clause,
        )
    )
        return true;

    const medium =
        /\b(?:audio|recording|clip|track|dialogue|conversation|announcement|interview)\b/i;
    for (const action of clause.matchAll(/\b(?:listen|listening|(?:re)?play|hear)\b/gi)) {
        const verb = action[0].toLowerCase();
        const subject = clause.slice(0, action.index).trim();
        // The object of a coordinated second predicate belongs to that predicate.
        const object = clause
            .slice((action.index ?? 0) + verb.length)
            .split(/\b(?:and|or|but)\b/i, 1)[0]
            .trim();
        // A pronoun or determiner-led subject can govern a declarative
        // predicate. An infinitive or a reader-directed clause is different.
        const actor =
            /\b(?:i|he|she|we|they)$/i.test(subject) ||
            /^(?:i|he|she|we|they)\b/i.test(subject) ||
            /^(?:a|an|the|my|our|their|his|her)\s+[\w'-]+(?:\s+[\w'-]+)*$/i.test(subject);
        if (actor && !/\byou\b|\b(?:is|are) to$/i.test(subject)) continue;
        if (verb === "hear") {
            if (
                /\byou(?:\s+will|['’]ll|\s+are going to|['’]re going to)\b/i.test(subject) ||
                (/\byou\b/i.test(subject) && medium.test(object))
            )
                return true;
        } else if (verb === "listening") {
            // A temporal step directs the learner. A continuous tense can
            // instead describe the events in the passage.
            if (
                /^(?:before|after|while|by|on)$/i.test(subject) ||
                (/\b(?:before|after)$/i.test(subject) && medium.test(object))
            )
                return true;
        } else if (verb === "listen" || medium.test(object)) {
            return true;
        }
    }
    return false;
}

function chinesePlayback(clause: string): boolean {
    const basis = /(?:根据|依据|结合|基于|从)/.test(clause);
    if (basis && /所听|听到的|(?:录音|音频)(?:[的中里内]|$)/.test(clause)) return true;
    if (/你将听到/.test(clause)) return true;
    for (const action of clause.matchAll(/(?:播放|重播|回放|重放|收听|听(?!力))/g)) {
        const object = clause.slice((action.index ?? 0) + action[0].length).trim();
        if (!basis && /^[了过]/.test(object)) continue;
        if (/(?:录音|音频|对话|独白|材料|短文)/.test(object)) return true;
        // In a numbered sequence the segment itself may be the object.
        if (
            action[0] === "听" &&
            /^(?:下[面列]|以下|第|[这那每各上下]?[一二三四五六七八九十\d]*段|完|后|并)/.test(object)
        )
            return true;
    }
    return false;
}

// This fallback cannot establish the requirements of an unlabelled excerpt.
function playbackStep(task: string): boolean {
    const commands = Array.from(task.matchAll(quotes), ([quote]) => quote.slice(1, -1));
    return [task, ...commands]
        .join("\n")
        .split(/[。.!?:;,、\n]/)
        .some((clause) => {
            const action = clause.replace(/^(?:[\s”’」"'•‣▪·◦◆#\-+]|\(?\d+\))+/, "");
            return englishPlayback(action) || chinesePlayback(action);
        });
}

// The offline checker also verifies page claims in these instructions.
// Only use the classified copy for comparisons, never for presentation.
export function taskRequirements(text: string): { instructions: string; playback: boolean } {
    const instructions = instructionText(text);
    return { instructions, playback: playbackStep(instructions) };
}

export function requiresPlayback(text: string): boolean {
    return taskRequirements(text).playback;
}
