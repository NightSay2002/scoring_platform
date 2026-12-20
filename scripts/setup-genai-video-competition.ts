// Run with DATABASE_URL set: npx tsx scripts/setup-genai-video-competition.ts
// https://events.hk-tag.org/wp-content/uploads/2026/10/genai-video-competition.html
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const name = "未來・無界影像｜Gen AI 短片創作大賽";
const streams = [
  ["小學組 Primary Stream", "本地小四至小六學生。"],
  ["中學組 Secondary Stream", "本地初中及高中學生。"],
  ["專上及青年組 Tertiary Stream", "本地專上院校學生（副學士、大專、大學）。"],
  ["公開組 Public / Open Stream", "一般市民、社區團體、社福機構、初創企業或職場人士等。"],
];

const rubric = [
  {
    name: "創意及故事敘事 Creativity & Storytelling",
    description: "故事是否有新穎角度、角色立體、情節完整，能否以短片形式清晰表達主題？",
    weight: 30,
  },
  {
    name: "主題及價值呼應度 Theme Alignment & Positive Values",
    description: "作品是否明確回應青年發展、數碼共融、反詐騙及「香港 2035」等主題，並傳遞正面、公民及倫理價值？",
    weight: 15,
  },
  {
    name: "技術與製作質素 Use of Gen AI & Production Quality",
    description: "合理及創新地運用 Gen AI 工具，畫面、聲音、剪接及字幕是否流暢，整體質素是否達到良好水準？",
    weight: 15,
  },
  {
    name: "原創實拍及攝影運用 Original Filming & Photography",
    description: "是否適當加入由參賽者自行拍攝的真實影片或照片，提升作品的真實感、原創性及香港本地特色？",
    weight: 10,
  },
  {
    name: "觀眾影響力及訊息清晰度 Audience Impact & Clarity",
    description: "影片是否具感染力或啟發性，訊息是否清楚易懂，能否引起目標觀眾的共鳴及反思？",
    weight: 25,
  },
  {
    name: "責任與倫理意識 Responsible Use of AI & Ethics",
    description: "有否尊重私隱及版權、避免仇恨或歧視內容、恰當運用真實資料與虛構元素，並具備基本的資訊素養及反騙意識？",
    weight: 5,
  },
];

async function main() {
  if (rubric.reduce((sum, item) => sum + item.weight, 0) !== 100) {
    throw new Error("Rubric weights must total 100%.");
  }

  // Never overwrite edits, change the default competition or reuse judge assignments.
  const existing = await prisma.competition.findUnique({ where: { name } });
  if (existing) {
    console.log("Competition already exists. No changes made.", existing.id);
    return;
  }

  // A single nested write creates the event, streams and criteria atomically.
  const competition = await prisma.competition.create({
    data: {
      name,
      description: "以 Gen AI 說好 2035 年的香港故事，聚焦青年發展、數碼共融、反詐騙與媒體素養。",
      categories: {
        create: streams.map(([stream, description], index) => ({
          name: stream,
          description,
          displayOrder: index + 1,
          criteria: {
            create: rubric.map((item, position) => ({
              ...item,
              displayOrder: position + 1,
              minScore: 0,
              maxScore: 100,
            })),
          },
        })),
      },
    },
  });
  console.log("Created competition", competition.id);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
