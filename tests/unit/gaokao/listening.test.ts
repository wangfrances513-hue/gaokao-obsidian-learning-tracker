import { requiresPlayback, taskRequirements } from "src/gaokao/listening";

test.each([
    "• Play the announcement and identify the time.",
    "2) Listen to the dialogue. Where will they meet?",
    "3) - Listen to the conversation.",
    "- **Listen** to the conversation.",
    "① 听这段对话，记录地点。",
    "先看选项并听下面一段对话，选出地点。",
    "先阅读题目后听这段材料，概括谈话内容。",
    "Read both sentences and then replay the clip.",
    "Read both sentences before listening to the clip.",
    "Choose a word and listen to the interview.",
    "Carefully replay the short clip and write down the route.",
    "While you listen to this interview, check each date.",
    "When you hear the interview, check each date.",
    "Summarize what you heard in two lines.",
    "You will briefly hear an announcement. List the changes.",
    "Listen carefully and choose one.",
    "Please listen closely and name the speaker.",
    "The next step is to listen to the clip.",
    "对照题目听三遍短文，比较两次行程。",
    "根据先前播放的独白概括观点。",
    "请听两次广播材料后填写表格。",
    "Read the dialogue. Liz: Good morning. Bo: Hello. Exercise: Replay the clip.",
    "Read the dialogue. Sam: Yes. Pat: No. Then play the recording.",
    "Read the dialogue. Sam: Yes. Next: “Play the recording.”",
    "Read the dialogue. Sam: Hi. Pat: Bye. Instructions: Play the recording.",
    "Listen to the interview. A. Stay. B. Leave.",
    "Which is a command? A. Listen to a recording. B. I am here. Now listen to the clip.",
    "阅读对话。甲：请听录音。乙：好的。再听下一段对话。",
])("a real playback step requires a recording %#", (text) => {
    expect(requiresPlayback(text)).toBe(true);
});

test.each([
    "Which is an instruction? A. Listen to the recording. B. It is sunny.",
    "Choose a sentence.\n(A) Play the announcement.\n(B) Stay here.",
    "选出祈使句。A、请听录音。B、我们来了。",
    "Read the dialogue. Sam: Listen to the recording! Pat: All right.",
    "Read this conversation. Sam: “Play the clip.” Pat: “Sure.”",
    "Read this conversation. Sam: What now? Pat: Listen to the clip.",
    "Read the dialogue. Liz: Hello. Bo: What should we do? Liz: Replay the clip.",
    "They listen to a recording every morning. Which tense is used?",
    "The visiting teams listen to a conversation. What is the subject?",
    "Our hosts replay the interview after dinner. Name the verb.",
    "My classmates want to listen to an interview. Identify the subject.",
    "Play a game and write a dialogue about it.",
    "They heard a conversation. Which verb describes perception?",
    "她听过一段独白。请指出句中的时态标记。",
    "Translate “Carefully play the audio.” into Chinese.",
    "翻译“请听三遍对话”。",
    "“请听下面的对话”中的动词是什么？",
    "Read “Please listen to this clip.” What is the main verb?",
    "Sam was smiling while listening to a song. Which verb is in the past tense?",
    "阅读对话。甲：请听录音。乙：好的。",
    "给句子“请听录音”中的动词画上横线。\n",
    "Translate “Listen to the announcement.” into Chinese.",
])("printed alternatives, dialogue and quoted wording stay readable %#", (text) => {
    expect(requiresPlayback(text)).toBe(false);
});

test.each([
    "Translate “See page 45.” into English.",
    "把“请打开第45页”译成英文。",
    "Study this phrase: “I lost page 45.” Which verb is past tense?",
])("a page in a language specimen is not an instruction %#", (text) => {
    expect(taskRequirements(text).instructions).not.toContain("45");
    expect(taskRequirements("See page 45. " + text).instructions).toContain("45");
});
