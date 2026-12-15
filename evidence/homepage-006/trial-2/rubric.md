# Blind assessment rubric, round 2 (homepage-006, revisions 1 and 2 of issue #165)

Written after the revisions were implemented and before any assessor ran; not changed after.
Three versions of one product homepage, labelled X, Y and Z at random (seeded shuffle; the mapping
is in `grader-mapping.json`, which no assessor saw): the head delivered before the revisions, and
the revised page under each of two candidate headlines, otherwise identical. Each assessor reads
all three: desktop tiles (1440 px wide, dark theme, two screens per tile), mobile tiles (390 px
wide, light theme, two screens per tile) and the visible page text with its links. Assessors are
not told which version is newer, what changed or why.

Score each version on each dimension from 1 to 5, independently (a tie is allowed), with one or
two sentences of evidence that cite what is on the page. For the three "first two chapters"
dimensions, judge only the hero and the chapter directly after it.

| Dimension | 1 | 3 | 5 |
|---|---|---|---|
| Vendor independence (first two chapters) | nothing says the product works across agents or providers, or it reads as tied to one | several agents are named, but that you can change agent or provider and keep your work is not said | a reader can say that it works with the agents they already have, that they are not tied to one agent or provider, and what that claim does not promise |
| Interoperability with existing tools (first two chapters) | reads as a replacement for the reader's tools | existing tools are mentioned, but how they connect, or that the product adds to them, is unclear | a reader can say that it connects the tools they already use (their agents, their repository host, their checks) and adds to them instead of replacing them |
| Productivity through continuity (first two chapters) | no reason given why this saves effort | saving effort is asserted without saying how | a reader can say what effort is saved (re-entering context, coordinating between agents, re-verifying) and that the claim is bounded, not universal |
| Visual distinctiveness | generic: could be any developer tool's template; decoration unrelated to the product | some recognizable elements, used inconsistently or only in one place | a coherent visual language of its own that recurs across sections and says something about the product |
| Visual hierarchy | a uniform wall of small text or panels; nothing leads the eye | headings and sections are distinguishable, but emphasis is spread thin, repetitive or dashboard-like | one clear focal point per screen; scale, contrast and space make the reading order obvious; visuals lead, detail follows |
| MCP and permissions comprehension | a reader cannot tell how agents share work, or would believe every client can do everything | clients and a protocol are named, but who may do what, and how far each was verified, is unclear | a reader can explain that clients share work through the repository, never by messaging each other, what each may do, how far each was verified, and what is a synthetic fixture |
| Product credibility | claims without evidence, or evidence that looks invented | some evidence, but it is hard to tell what is real, measured or simulated | the product is shown working; numbers carry their method and limits; real, recorded and synthetic are labelled; nothing overclaimed |
| Mobile usability | text or controls unusable at 390 px: overflow, clipped labels, tiny targets | usable but long, cramped or hard to scan | comfortable reading, large targets, visuals that fit, a sensible length |

Then answer, for the two versions that differ only in their headline: which headline lets a
newcomer understand sooner what the product is and why they would want it, and why. Say also if
either headline claims more than the page supports.

Report also, for each version, the single biggest weakness you see, and anything on the page you
believe is inaccurate or overclaimed.
