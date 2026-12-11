// Describes a photo in words with a vision model on llm.winlab.tw (OpenAI
// compatible): one or two sentences and a few tags, in Traditional Chinese,
// for search. Off unless GALLERY_CAPTION_KEY is set.

const url = () =>
  (process.env.GALLERY_CAPTION_URL || "https://llm.winlab.tw/v1").replace(
    /\/$/,
    ""
  )
export const captionModel = () =>
  process.env.GALLERY_CAPTION_MODEL || "qwen4-35b-a3b-fp8"
export const captionEnabled = () => Boolean(process.env.GALLERY_CAPTION_KEY)

const PROMPT = `你在整理一個實驗室的相簿。看這張照片，只回一個 JSON 物件，不要 markdown：
{"description": "1 到 2 句，寫照片裡的場景、活動、物品與大約人數", "tags": ["5 到 10 個短標籤，包含場景、活動、物品、人數，例如 3人"]}
規則：
- 一律用台灣繁體中文，不要用簡體字。
- 不要描述人的長相、身材、膚色或表情，也不要猜名字。
- 看得到的字（招牌、螢幕、海報）可以寫進描述。
- 是插畫、截圖或迷因就直接說是插畫、截圖或迷因。`

// Common characters that exist only in Simplified Chinese. The model slips
// into them now and then (8 of 289 lab photos); such an answer is asked for
// once more.
const SIMPLIFIED = new Set(
  "这个们说时过还会对发现动样场边网电车开关门问题间头见气东长专业从为当进运实变体书经图让达农华岁乐丽厅饭馆块钟钱铁锅鱼鸟龙龟虾灯烧热点戏视觉节认识记读语请谁调谈该轻较辆连适选邮钥铃银锁镜键队阳阴陆难预领题风飞马骑鸡麦黄齐龄"
)
const simplified = (text: string) => [...text].some((c) => SIMPLIFIED.has(c))

export type Caption = { description: string; tags: string[] }

function parse(content: string): Caption | null {
  const json = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1)
  try {
    const value = JSON.parse(json) as { description?: unknown; tags?: unknown }
    const description =
      typeof value.description === "string" ? value.description.trim() : ""
    const tags = Array.isArray(value.tags)
      ? [
          ...new Set(
            value.tags
              .filter((t): t is string => typeof t === "string")
              .map((t) => t.trim())
              .filter((t) => t && t.length <= 20)
          ),
        ].slice(0, 10)
      : []
    return description ? { description: description.slice(0, 300), tags } : null
  } catch {
    return null
  }
}

async function ask(imageWebp: Uint8Array): Promise<Caption | null> {
  const response = await fetch(`${url()}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.GALLERY_CAPTION_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: captionModel(),
      max_tokens: 600,
      temperature: 0.2,
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: {
                url: `data:image/webp;base64,${Buffer.from(imageWebp).toString("base64")}`,
              },
            },
            { type: "text", text: PROMPT },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok)
    throw new Error(`caption ${response.status}: ${await response.text()}`)
  const body = (await response.json()) as {
    choices?: { message?: { content?: string } }[]
  }
  return parse(body.choices?.[0]?.message?.content ?? "")
}

/** A description and tags for one photo (its large webp). Null when the
 * model gave no usable answer twice. */
export async function captionPhoto(imageWebp: Uint8Array) {
  let caption: Caption | null = null
  for (let attempt = 0; attempt < 2; attempt++) {
    caption = await ask(imageWebp)
    if (caption && !simplified(caption.description + caption.tags.join("")))
      return caption
  }
  return caption
}
