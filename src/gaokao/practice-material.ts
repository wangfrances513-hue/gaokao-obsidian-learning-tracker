// Only a question-side embed in the prepared Prompt can authorize a diagram.
// Never infer material from Source, Original Evidence or a neighbouring image.
export const diagram =
    /!\[\[(资源\/图片\/(?:[^[\]|#\n\\/]+\/)+([0-9a-f]{64})\.(png|jpg|jpeg))\]\]/g;

// Match labels on a comparison copy only. Never deliver the normalized text.
export function compact(text: string): string {
    return text.normalize("NFKC").replace(/[\s*_~\x60\p{Default_Ignorable_Code_Point}]/gu, "");
}

// Preserve circled list boundaries before NFKC turns them into bare digits.
// This is a comparison copy only. The surface always receives the original.
function practiceLines(text: string): string[] {
    return text.split(/[\r\n\u2028\u2029]+/).map((raw) =>
        compact(raw.replace(/_{3,}/g, "□").replace(/[①-⑳㉑-㉟㊱-㊿❶-❿➀-➓➊-➓]/g, "•"))
            .replace(/\$/g, "")
            .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g, "$1")
            .replace(/^\|+/, "")
            .replace(
                /^(?:(?:[-+•‣∙·▪◦◆◇▶→#]|(?:第|步骤?|step)?(?:[(【[]?(?:[0-9]{1,4}|[一二三四五六七八九十]+|(?:[ivxl]|[ivxlcdm]{2,6}))[)】\].、:]+|[0-9一二三四五六七八九十]+步[:.]?)))+/i,
                "",
            ),
    );
}

function maskRequest(label: string): string {
    return label.replace(
        /(?:(?:选出|选择|找出)正确(?:答案|选项)|(?:choose|select|pick)(?:the|one)?(?:correct|best|right)?(?:answer|option|choice))[:.]?(?=(?:[A-H][.)、]|\d+[.)、].+?\d+[.)、]|\([A-H]\)|\([A-H](?:[-–—,]|or)[A-H])|$)|正确的是(?=[A-H][.、)]\S+?[B-H][.、)])/gi,
        "?",
    );
}

function declaresChoice(value: string): boolean {
    const label = maskRequest(value.replace(/\$/g, ""));
    if (
        /(?:^|[。.!,:;?+—-])(?:(?:the)?(?:correct|best|right)(?:choice|option|answer)(?:is|[:=])(?:option|choice)?[([]?[A-H][)\]]?|(?:option|choice)?[([]?[A-H][)\]]?(?:iscorrect|isright|✅)|选[A-H甲乙丙丁]项?即可)(?=$|[。.!,:;()—-]|because|since|as(?:it|the)|for(?:it|the)|which|理由|因为)/i.test(
            label,
        )
    )
        return true;
    return (
        /(?:参考(?:选项|解答)|正确(?:项|选择)|correctchoice)(?:[:=】\]]|(?:为|是)?[(【[]?[A-H甲乙丙丁戊己庚辛壬癸](?![a-z]))|(?<![回作简问应抢填对])答[:=】\]]/i.test(
            label,
        ) ||
        /(?:^|[-+(【[。.!,:;?]|本题|此题)(?:答?选择?|应(?:当|该)?选择?|正确的[为是])[:=]?[(【[]?[A-H甲乙丙丁戊己庚辛壬癸]+(?:[、,和及][A-H甲乙丙丁戊己庚辛壬癸]+)*[)】\]]?项?(?:$|[。.!,:;])/i.test(
            label,
        ) ||
        /(?:^|[-+(【[。.!,:;?]|本题|此题|(?<!若)(?<!如果)(?<!假设)(?<!假如)(?<!判断)(?=选项))(?:选项)?[(【[]?[A-H甲乙丙丁戊己庚辛壬癸][)】\]]?项?[为是]?(?:正确(?:的|选项|答案)?|对的|[✓✔√])(?:$|[。.!,:;]|因为|理由)/i.test(
            label,
        ) ||
        /(?:choice|option)\(?[A-H]\)?is(?:correct|right)(?:$|[。.!,:;])/i.test(label)
    );
}

function workedLine(line: string, afterTask: boolean, cues: boolean): boolean {
    // A formula in the givens is not automatically a worked answer.
    if (
        /^(?:(?:正确)?(?:答案|参考答案|解答|答案解析)\||(?:答案|答)[(]?[A-H][)]?(?=$|[.。,:;])|(?:(?:answer)?key|ans(?:wer)?s?)[:.=—-]?(?:[0-9]+[.)、:])?[(]?[A-H][)]?(?=$|[.。,:;]|\d)|(?:[0-9]+[.)、][A-H]){2,}[.。]?|[A-H][.)、].+[✓✔✅]$)/i.test(
            line,
        ) ||
        /(?:^|[.,。;:!?])(?:[(]?[A-H][)]?is(?:the)?(?:correct|best|right)(?:answer|choice|option)|(?:the)?(?:correct|best|right)(?:choice|answer|option)[—–-]+[(]?[A-H][)]?|(?:therefore|thus|hence|so)[,:]?(?:choose|pick|select)(?:option|choice)?[A-H]|(?:wecan)?ruleout(?:option[s]?)?[A-H])(?=$|[.,。;:!—-]|because|since|as(?:the|it)|and)/i.test(
            line,
        ) ||
        /(?:^|[。,!;:])(?:由(?:题意|已知|上式|此)|移项|化简|整理|代入|计算|配方|联立|两边同(?:乘|除)[^。;!?]{0,12})(?:可|即)?(?:得(?:到(?=[a-z0-9]{1,8}=)|(?!到|出))|知)[^?。;!]*(?:=|等于|为|是)(?![^。!?;]*□)[^?。;!]+[。!]?$|^(?:解得|由此可得|可知|所以|故)(?:所求(?:的)?(?:结果|值)?|应(?:填|选)|答案)(?:是|为|:)?[^?;!]+$|^(?:[^。!?;『「“]*[=∵][^。!?;『「“]*)?(?:∴|⇒|\\(?:Rightarrow|implies|therefore))[^?;!]*=/.test(
            line,
        )
    )
        return true;
    if (
        (afterTask || cues) &&
        /^(?:(?:先|首先|请先)(?:移项|配方|代入|通分|作图|画图|联立|消元|求导|化简)|两边同时(?:加|减|乘|除)|(?:移项|代入|配方|化简):)(?![^。!]*\?)|^[-+0-9a-z().^{}]+=[-+−]?[0-9]+(?:\.\d+)?[,;](?:代回|验证|检验|验算|成立|因为|故|所以)/i.test(
            line,
        )
    )
        return true;
    if (
        cues &&
        /^(?:(?:题目|题干|原题):|(?:若|已知)[^?。]+=[^?。]*,求|(?:最终|所求|结果|结论)[^。!?;]*(?:=|等于|为)[^。!?;]+[。!]?$)/.test(
            line,
        )
    )
        return true;
    return (
        (afterTask || cues) &&
        /^(?:(?![A-H][.、)])[-+0-9a-z().^{}]+=[-+−]?(?:[0-9]+(?:\.[0-9]+)?|\\frac\{\d+\}\{\d+\})[.。]?|(?![A-H][.、)])[-+0-9a-z().^{}]+=[^?。:=,;]+=[-+−]?(?:\d+(?:\.\d+)?|\\frac\{\d+\}\{\d+\})[。.]?)$/i.test(
            line,
        )
    );
}

export function discloses(text: string, cues = false): boolean {
    // A word beginning with A-H is not a choice. Check boundaries before compacting.
    const words = text.normalize("NFKC").replace(/[*_~\u200b]/g, "");
    if (
        /\b(?:best|right|correct)\s+(?:choice|answer|option)\s*(?:is\b|=)\s*(?:(?:choice|option)\s*)?[([“‘"\x27]?[A-H]\b(?![)“”’"\x27]?\s*(?:\?|or\b[^.?!]*\?))/i.test(
            words,
        )
    )
        return true;
    if (
        /(?:^|\n)[-*\s]*第\s*\d+\s*题(?:\s+|[:：])[(（]?[A-H][)）]?(?=[ \t]*(?:[。.!，,；;]|$|\n))/i.test(
            text,
        )
    )
        return true;
    const lines = practiceLines(text);
    const joined = lines.join("");
    let afterTask = false;
    const options = /A[.、)].+?B[.、)]/.test(joined);
    for (let line of lines) {
        // A causal claim inside an option is itself under examination.
        if (!cues && !afterTask) {
            line = line.replace(/(例如[^。!?;]*?),(?=所以[^。!?;]+。.{2,})/g, "$1 ");
            // An experimental alternative may itself be referenced in the choices.
            if (options)
                line = line.replace(/方法([0-9一二三四五六七八九十]+):/g, (match, n) =>
                    new RegExp("[A-H][.、)]方法" + n + "(?!\\d)").test(joined) ? "方案:" : match,
                );
        }
        if (!cues && options && /^[A-H][.、)]/.test(line)) {
            line = line.replace(/,(?=(?:故|所以|因此|从而)[^。!?;]*(?:为|等于))/g, " ");
        }
        if (
            /(?:^|[。.!?;:])(?:[【[]?(?:解题方法|方法|思路|点拨|解析|解题步骤|解法?|技巧|提示(?:词|一下)?)(?:[(]?[一二三四五六七八九十0-9]+[)]?)?(?:[:】\]→⇒]|(?=先|请先))|\[[^\]\n]+\]:)/.test(
                line,
            ) ||
            /(?:^|[。!?,;])(?:故|所以|因此|从而|由此可得|可得|解得|得出)[:]?[^。!?;]*(?:=|等于|(?<!更)为)(?![^。!?;]*[□]|[^。!?;]*\(\))[^。!?;]+(?:[。!]?$|[。;](?=[^?]*$))/.test(
                line,
            ) ||
            workedLine(line, afterTask, cues) ||
            declaresChoice(line)
        )
            return true;
        if (/[?]|(?:求|计算|选出|选择|判断|正确的是)/.test(line)) afterTask = true;
    }
    if (
        lines.length > 1 &&
        (declaresChoice(joined) ||
            /答案[:=]?[A-H](?:[。.!)]|$)/i.test(maskRequest(joined)) ||
            /(?:^|[.。!?:])(?:答案|解得|故选)[:=]?[(]?[A-H](?:[。.!)]|$)|(?:解得|故|所以)[^。!?;]{0,28}=[^。!?;]*[。.!]?$/i.test(
                joined,
            ))
    )
        return true;
    if (
        (cues && lines.filter((x) => /^[A-H][.)、]/.test(x)).length > 1) ||
        /(?:^|[。.!?])(?:[0-9]+[.、)])[A-H](?:[0-9]+[.、)][A-H])+/i.test(compact(text))
    )
        return true;
    if (
        lines.length > 1 &&
        /^[A-H][。.]?$/i.test(lines[lines.length - 1]) &&
        /[A-H][.、)]/.test(joined)
    )
        return true;
    // Identify the material noun before whitespace removal erases word boundaries.
    let label = compact(
        text.replace(
            /\bsolution\s+is\s+(?:heated|cooled|stirred|diluted|mixed|added|filtered|poured|evaporated|acidic|alkaline|neutral|colou?rless|aqueous|saturated|dilute|concentrated|(?:(?:pale|dark|light|deep)\s+)?(?:red|orange|yellow|green|blue|indigo|violet|purple|pink|black|white|brown|clear|cloudy|opaque|transparent|translucent)(?=[.!?,]\s*[^.!?]*\b(?:heat(?:ing|ed)?|cool(?:ing|ed)?|evaporation|filtration|dilution|stirring|precipitate|reagent|colou?r)\b))\b/gi,
            "substance",
        ),
    );
    // Exempt only the request itself, so a following answer label still vetoes the item.
    label = label.replace(
        /(?:正确)?(?:答案|选项)(?:应(?:当|该)?)?(?:是|为|选)(?:(?:多少|几|什么|哪|否)|[(【[]?[A-H甲乙丙丁戊己庚辛壬癸][)】\]]?(?:吗\?|(?:还是|或(?:者)?)[(【[]?[A-H甲乙丙丁戊己庚辛壬癸][)】\]]?\?))/gi,
        "?",
    );
    label = maskRequest(label).replace(
        /(?:^|[。.!?])(?:(?:explainyour|(?:pick|select|choose)(?:the|one)?(?:correct|best|right)?)?answer):(?=(?:is|are|what|which|how|why|when|who|where|does|do|can)[^?!。]*\?)/gi,
        "?",
    );
    if (
        /比较[^。!?]{0,12}(?:答案|回答|解答)[^。!]*\?[^。!?]*甲的?答案[为是][^。!?]*乙的?答案[为是]/.test(
            label,
        )
    )
        label = label.replace(/([甲乙]的?)答案[为是]/g, "$1给出");
    return (
        /(?:答案|正确选项|提示|重点任务|解答|解法|解题思路|详解)[:=】\]]|参考答案|故选|解析(?!几何|表达式|式|法|函数|解)|(?:答案|正确选项)(?:应(?:当|该)?)?(?:是|为|选)(?![?？])/i.test(
            label,
        ) ||
        /(?:(?:本题|此题|这(?:一)?题|本小题|所以|因此)(?:应(?:当|该)?)?选择?|选项(?:为|是)|正确(?:答案|选项)|correct(?:answer|option)|answerkey|(?:答案|answer|key)(?=[(【[]))[(【[]?(?:[A-H甲乙丙丁戊己庚辛壬癸]+|[-+−]?\d+(?:\.\d+)?)(?![A-Za-z]|[)】\]]?(?:(?:还是|或(?:者)?)[(【[]?[A-H甲乙丙丁戊己庚辛壬癸][^。!?]*\?|吗\?))/i.test(
            label,
        ) ||
        /(?:answer(?:key)?|solution|hint|explanation)[:=】\]]|(?<!which)(?<!what)(?:answer|correctoption)is(?!correct[?]|which|what)|(?<!which)(?<!what)solutionis(?!correct[?]|which|what)|(?:答案|提示|解题思路|详解|解法)如下|提示(?:为|是)/i.test(
            label,
        ) ||
        lines.some((line) =>
            /^[-+【[]?(?:key[:=][A-H](?:[.。),，、]|$)|解:|(?:答案|正确答案|提示|详解|(?:correct)?answer|solution|hint)(?:$|(?:[A-H甲乙丙丁戊己庚辛壬癸]+|[-+]?\d+(?:\.\d+)?)(?:[.。)]|$)))/i.test(
                line,
            ),
        )
    );
}

// Necessary evidence only. Correspondence still needs source review.
function descriptionEvidence(label: string, line: string): boolean {
    const detail = line.slice(line.indexOf(":") + 1);
    if (
        /(?:损坏|丢失|缺失|未附|无法(?:显示|加载|辨认|识别|查看)|加载失败|看不清|不可见|(?:见|查看|参考|参见)(?:原图|附件|附图|原卷))/.test(
            detail,
        )
    )
        return false;
    if (/矩形|长方形/.test(label) && /面积|周长/.test(label)) {
        const value =
            /\$?(?:√|\\sqrt\{)?(?:\d+(?:\.\d+)?|[一二三四五六七八九十百]+(?!个|条|边)|[a-zα-ω](?![a-z]))\}?\$?/
                .source;
        const assigned = "(?:为|是|=|:)?" + value;
        const pair =
            "(?:长[、与和,]?宽|(?:[两二]条?)?邻边长?|两(?:条)?边长?|矩形(?:的)?边长|长方形(?:的)?边长)(?:分别)?(?:为|是|=|:)?";
        const matches = (rule: string) => new RegExp(rule, "i").test(detail);
        return (
            (matches("长(?:度)?" + assigned) && matches("宽(?:度)?" + assigned)) ||
            matches(pair + value + "(?:[毫厘分千]?米|[ckdm]?m)?[、与和,及×]" + value) ||
            matches("一条?边长?" + assigned + "[^。]*另(?:一条?)?边长?" + assigned)
        );
    }
    return true;
}

/** Only an external A4 check can supply separately verified figures or pages.
 * The reader accepts only embedded diagrams from the R2 prompt itself. */
export function unsafePractice(
    text: string,
    round: "R2" | "R3" | "A4",
    verifiedVisual = false,
): boolean {
    const body = round === "R2" ? text.replace(diagram, "题图") : text;
    const label = compact(body);
    const math = /\$\$[^$]+\$\$|\$[^$\n]+\$/g;
    if (body !== text && text.match(math)?.some((span) => span.includes("![["))) return true;
    if (
        !label ||
        body.split(/\r?\n/).some((line) => /^-?(?:\.{3,}|…+)$/.test(compact(line))) ||
        /无答案题面或现实作答任务|缺少可用|待补|待核|[\u202a-\u202e\u2066-\u2069]/.test(body) ||
        /\[\[|!\[|\]\(|(?:https?|obsidian|javascript|data|file):|\\(?:href|url|style|class|cssId|require|html\w*|unicode|includegraphics|(?:re)?newcommand|def|gdef|[a-z]*link|include|input)/i.test(
            label,
        ) ||
        /^\s*>|\x60\x60\x60/im.test(body)
    )
        return true;

    // Inspect links and commands even inside math. Exempt comparison signs only
    // in bounded arithmetic spans, never an entire unchecked TeX fragment.
    let unsafeMath = false;
    let plain = body.replace(math, (span) => {
        if (
            /[<>]/.test(span) &&
            (/[^$\s\p{L}\p{N}\p{Sm}°′″·℃%‰+\-*/=.,^_{}()[\]<>\\|:!]/u.test(span) ||
                /<\s*(?:[!/?]|[a-z][\w-]*(?:\s+[a-z][^<>,]*)?\s*\/?>|(?:script|img|iframe|style|svg|video|audio|details)\b)/i.test(
                    span,
                ))
        )
            unsafeMath = true;
        return "";
    });
    plain = plain.replace(/([0-9])\s*<\s*(?=[0-9])/g, "$1≤");
    if (unsafeMath || /[<$]/.test(plain) || (round === "R3" && plain.includes(">"))) return true;

    const withoutFigure = body === text && !(round === "A4" && verifiedVisual);
    if (
        round !== "R3" &&
        withoutFigure &&
        (/^(?:[A-H][.、)][+\-−]?\d+(?:\.\d+)?){2,}$/i.test(label) ||
            /^(?:(?:请)?(?:根据|结合|依据)?(?:上述条件|表中数据|上表|下表),?(?:回答|求|计算|概括)[^?。]*[。?]?|(?:请)?(?:回答|阅读)(?:下列|下面|以下)(?:问题|材料)[^。!?:]*[。?]?|(?:下列|以下)[^。?]*正确的是\(\))$/.test(
                label,
            ) ||
            /(?:且|并且|以及|或者)$/.test(label) ||
            /^(?:\([0-9]+\))?(?:结合|根据|利用)第?[(]?1[)]?问的?结论[,，]?求/.test(label) ||
            /^(?:which|what)[^?]*accordingtothepassage\?[A-H][.、)]/i.test(label))
    )
        return true;
    // A requested construction consumes no existing drawing. Inspect the rest for references.
    const context = label.replace(
        /(?:画出?|绘制|作出?|构造)(?:如下|下列|以下)(?:图形|图像|曲线|示意图)/g,
        "",
    );
    const needsFigure =
        /(?:根据|参照|观察|依据|结合|见|如下?|由|读|阅读|分析|参阅)(?:(?:左|右|上|下)(?:侧|方|面|边)?|所[给附示]|附|下列|以下)?的?(?:(?:电路|受力|结构|装置|系谱|遗传系谱|流程|实验装置|坐标|统计|关系|模式|曲线)(?:示意)?图|示意图|图表|曲线(?!方程|函数|\$|[a-z][=:(]))|(?:详?见|参阅|参见)(?:原图|原卷|附件)|(?:题图|图片|图像|示意图|原图|附图)(?:缺失|丢失|不可见|未显示|未提供)|如[下右左上]?图|见[下右左上]?图|[下右左上附]图|图[中甲乙丙丁一二三四五六七八九十0-9]|由图可|(?:图|虚线|实线|箭头|阴影)所示|据图(?!像的)|看图|读图作答|图示中|所[给附示](?:的)?(?:示意)?图|[甲乙丙丁]图|(?:figure|fig\.?|diagram|graph|chart)(?:below|above|\d)|(?:the|following)(?:figure|diagram)/i.test(
            context,
        );
    // A wrapped label still describes the next line. Compare only, preserve the prompt.
    const description = body.replace(
        /((?:图形条件的无答案文字重建|无答案图形条件重建)[:：])[ \t]*\r?\n/g,
        "$1",
    );
    const hasDescription =
        round !== "R3" &&
        description
            .split(/\r?\n/)
            .some(
                (line) =>
                    /^(?:图形条件的无答案文字重建|无答案图形条件重建):(?!(?:(?:请|具体请|详情|具体|详请)?(?:详?见|参见|查看|看|查阅|参考|同|如)(?:原图|图|附件|附图|附录|原卷|原文|原题|图片|上图|下图|右图|左图)|(?:附件|附图|原图)(?:中|里|见|[。.]?$)|(?:题图|图片|图形|图像|示意图|图|附件|原图|条件|数据|内容|材料)?(?:缺失|缺少|缺省|丢失|不可用|不可见|未显示|未给出?|未提供|未附|未上传|缺图|无图|略去|暂无|省略|已略|略)|图见|(?:无|略)[。.]?$))(?=.*[\p{L}\p{N}])/u.test(
                        compact(line),
                    ) && descriptionEvidence(label, compact(line)),
            );
    return needsFigure && !hasDescription && withoutFigure;
}
