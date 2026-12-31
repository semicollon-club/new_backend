import { z } from "zod";

// 관리 화면(homepage 의 components/PostEditor.tsx)이 오류 문구를 그대로 보여 준다. 화면이 영문이라 문구도 영어다.

const text = (name: string, max: number) => z.string().trim().max(max, `${name} can be up to ${max} characters.`);

const slug = z
  .string()
  .trim()
  .min(1, "Add an address.")
  .max(60, "The address can be up to 60 characters.")
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single hyphens in the address.");

const words = (name: string, max: number, length: number) =>
  z
    .array(z.string().trim().min(1).max(length, `Each ${name} can be up to ${length} characters.`))
    .max(max, `Use up to ${max} ${name}s.`)
    .transform((list) => [...new Set(list)]);

/** https 주소이거나 이 사이트 안의 경로(/asahi)인지. 프론트가 이 값을 그대로 href 에 넣는다. */
function isLink(url: string): boolean {
  return /^\/(?![/\\])\S*$/.test(url) || (url.startsWith("https://") && URL.canParse(url));
}

const link = z.object({
  label: text("Link text", 60).min(1, "Add text for each link."),
  url: text("A link", 500).refine(isLink, "Start links with https://, or with / for a page on this site."),
});

// 첫 오류만 알려 주므로, 칸의 순서를 화면과 같게 둔다.
export const activityInput = z
  .object({
    title: text("The title", 80).min(1, "Add a title."),
    slug,
    type: z.enum(["project", "research", "study"]),
    topic: text("The topic", 40),
    author: text("The author", 50),
    summary: text("The summary", 200),
    notes: text("The notes", 20_000),
    destination: link.nullable(),
    resources: z.array(link).max(10, "Use up to 10 links."),
    tags: words("tag", 12, 30),
    aliases: words("search word", 30, 50),
    related: z.array(slug).max(6, "Choose up to 6 related posts."),
    // 그림은 프론트에만 있으므로 이름 모양만 본다. 새 그림을 추가할 때 이 서버를 고치지 않아도 된다.
    artwork: z.string().regex(/^[a-z]{1,20}$/, "Choose an artwork."),
    featured: z.boolean(),
    status: z.enum(["draft", "published"]),
  })
  // 초안은 쓰다 만 채로 저장할 수 있다. 공개하려면 화면에 보이는 칸이 모두 있어야 한다.
  .superRefine((post, ctx) => {
    if (post.status === "draft") return;
    for (const field of ["topic", "author", "summary", "notes"] as const) {
      if (!post[field]) ctx.addIssue({ code: "custom", path: [field], message: `Add the ${field} before publishing.` });
    }
  });
