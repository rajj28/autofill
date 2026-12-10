/** Made-up people in the shape LinkedIn's website loads them. Tests only. */
export const ME = "ACoAAtest_me";
export const OTHER = "ACoAAtest_other";

const dash = "com.linkedin.voyager.dash.identity.profile";
const entry = (type: string, id: number, fields: object, owner = ME) => ({
  $type: `${dash}.${type}`,
  entityUrn: `urn:li:fsd_profile${type}:(${owner},${id})`,
  ...fields,
});

export const profileBody = {
  data: { "*elements": [`urn:li:fsd_profile:${ME}`] },
  included: [
    {
      $type: `${dash}.Profile`,
      entityUrn: `urn:li:fsd_profile:${ME}`,
      publicIdentifier: "sam-tester",
      headline: "Backend engineer",
      summary: "I build quiet systems.",
      geoLocation: { "*geo": "urn:li:fsd_geo:1" },
    },
    { $type: `${dash}.Profile`, entityUrn: `urn:li:fsd_profile:${OTHER}`, headline: "Someone else" },
    entry("Position", 1, {
      title: "Engineer",
      companyName: "Acme",
      description: "Ran the payments service.",
      dateRange: { start: { year: 2024, month: 6 } },
    }),
    entry("Position", 2, { title: "Their job", companyName: "Elsewhere" }, OTHER),
    entry("Certification", 3, {
      name: "Cloud Associate",
      authority: "Cloud Co",
      url: "https://certs.example/3",
      dateRange: { start: { year: 2024, month: 4 } },
    }),
    entry("Certification", 4, { name: "Old badge", authority: "Cloud Co", dateRange: { start: { year: 2018 }, end: { year: 2020 } } }),
    entry("Education", 5, {
      schoolName: "Test University",
      degreeName: "BTech",
      fieldOfStudy: "Computer Science",
      dateRange: { start: { year: 2019 }, end: { year: 2023 } },
    }),
    entry("Project", 6, { title: "CI/CD map", description: "Shows every pipeline.", url: "javascript:alert(1)" }),
    entry("Honor", 7, { title: "First prize", issuer: "Hack Week", issuedOn: { year: 2023, month: 2 } }),
    entry("Publication", 8, { name: "On queues", publisher: "Test Journal", publishedOn: { year: 2022, month: 9 } }),
    entry("Skill", 9, { name: "Go" }),
  ],
};

export const topCardBody = {
  data: { "*elements": [`urn:li:fsd_profile:${ME}`] },
  included: [{ $type: "com.linkedin.voyager.dash.common.Geo", entityUrn: "urn:li:fsd_geo:1", defaultLocalizedName: "Pune, India" }],
};

/** 7 March 2026, in LinkedIn's numbering. */
export const activity = (offset: number) => String(BigInt(Date.UTC(2026, 2, 7)) * BigInt(2 ** 22) + BigInt(offset));

const update = (offset: number, author: string, words: string, shareAudience: string) => ({
  $type: "com.linkedin.voyager.dash.feed.Update",
  entityUrn: `urn:li:fsd_update:(urn:li:activity:${activity(offset)},MEMBER_SHARES,DEBUG_REASON,DEFAULT,false)`,
  metadata: { shareAudience },
  actor: { image: { attributes: [{ detailData: { nonEntityProfilePicture: { "*profile": `urn:li:fsd_profile:${author}` } } }] } },
  commentary: { text: { text: words } },
  socialContent: { shareUrl: `https://www.linkedin.com/posts/x?rcm=${ME}` },
});

const updates = [
  update(1, ME, "Shipped the queue rewrite\n\nIt is twice as fast.", "PUBLIC"),
  update(2, OTHER, "A post I only reposted", "PUBLIC"),
  update(3, ME, "For my connections only", "CONNECTIONS"),
];

export const postsBody = {
  data: {
    data: { feedDashProfileUpdatesByMemberShareFeed: { metadata: {}, "*elements": updates.map(({ entityUrn }) => entityUrn) } },
  },
  // The last one is only mentioned by the others, not part of the member's feed.
  included: [...updates, update(4, ME, "Quoted inside another post", "PUBLIC")],
};
