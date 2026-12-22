---
name: quality-round
description: Take a piece of work from finished to ready to merge - research, build, measure, look with fresh eyes, fix, measure again. Use when several changes are joined, before a merge to main or going live, or when asked to check or raise the quality of the site.
---
# A quality round

One session leads: it plans, builds, joins branches and is the only one that commits to a shared branch. The agents in `.claude/agents/` each start with a clean head and report back to it. They don't talk to one another, so one wrong idea can't spread.

1. **Research** (`researcher`): only for what the project hasn't done before. One question an agent.
2. **Build:** one agent or the lead to a set of files, each on its own branch. No two write the same file.
3. **Join** the branches, then the **gate** (`gatekeeper`, or `node tools/gate/gate.mjs <commit> --base main --time`). Numbers decide. Over a limit: fix it or leave the change out. Never loosen a limit to pass.
4. **Look** (`fresh-eyes`) at the joined site, without telling it what changed.
5. **Fix** every fault it scores 3, and the 2s that take under half an hour each. The rest go on the list for later. Then the gate again.
6. **Safety** (`safety-checker`) over everything that would become public.
7. **Stop** after two rounds of 4 and 5, or sooner when a round finds nothing scored 2 or 3. Then report what was fixed, what is left and the numbers.

What agents say is a lead, not a fact: check each finding in the code or a picture before acting on it. When a measurement and an opinion disagree, the measurement wins.

Never part of a round: pushing, deploying, rendering the loading film, loosening a limit, or changing a settled choice. Those wait for the owner's own yes.

One graphics card: at most two agents that open the site at once, plus any that only read. Run big jobs one at a time.
