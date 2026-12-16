# Blind assessment rubric (homepage-006, issue #165)

Written after the implementation and before any assessor ran; not changed after. The first four
dimensions are homepage-005's rubric, unchanged; the last two are the ones issue #165 adds. Two
versions of one product homepage, labelled X and Y at random (seeded shuffle; the mapping is in
`grader-mapping.json`, which no assessor saw). Each assessor reads both versions: desktop tiles
(1440 px wide, light theme, two screens per tile), mobile tiles (390 px wide, dark theme, two
screens per tile) and the visible page text with its links. Assessors are not told which version
is newer, what changed or why.

Score each version on each dimension from 1 to 5, independently (a tie is allowed), with one or
two sentences of evidence that cite what is on the page.

| Dimension | 1 | 3 | 5 |
|---|---|---|---|
| Marketing clarity | after the first screen a newcomer cannot say what the product is or who it is for | what and who are clear only after reading several sections | within the first screen a developer can say what it is, who it is for and what to do next |
| Visual hierarchy | a uniform wall of small text; nothing leads the eye | headings and sections are distinguishable, but emphasis is spread thin or repetitive | one clear focal point per screen; scale, contrast and space make the reading order obvious |
| Product credibility | claims without evidence, or evidence that looks invented | some evidence, but it is hard to tell what is real, measured or simulated | the product is shown working; numbers carry their method and limits; real and simulated are labelled |
| Mobile usability | text or controls unusable at 390 px: overflow, tiny targets, unreadable panels | usable but long, cramped or hard to scan | comfortable reading, large targets, panels that fit, a sensible length |
| Visual distinctiveness | generic: could be any developer tool's template; decoration unrelated to the product | some recognizable elements, used inconsistently or only in one place | a coherent visual language of its own that recurs across sections and says something about the product |
| MCP comprehension | a reader cannot tell what MCP has to do with the product, or would believe every client can do everything | MCP is mentioned and some clients are named, but who may do what, and how far each was verified, is unclear | a reader can explain how different agents and clients share the same work through MCP or the CLI, what each may do (read, write, run locally), how far each was verified, and what is not claimed |

Report also, for each version, the single biggest weakness you see, and anything on the page you
believe is inaccurate or overclaimed.
