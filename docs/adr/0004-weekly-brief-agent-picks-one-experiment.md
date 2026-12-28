# Let the weekly-brief agent pick one experiment, not write the Turn

The old `weekly-brief` agent wrote a second Weekly Turn that nothing stored. Its tools could write research data, and only its prompt forbade that. The Friday job already writes and stores the Turn, so we keep that job for the text and give the agent the one task that needs judgment: choose one recipe to make this weekend, the Weekend Pick, with reasons taken from claims. The agent can only save a pick. A person answers it.

Each week offers a different recipe, so a recipe is never picked twice, also when its pick was not answered or was refused. When no open recipe is left, or no claim says enough about one, that Turn has no pick. Only the Friday job starts a run: each run uses up a recipe, so with the "Generate" button each new try would use up another one. The trial lasts three Fridays, because the golden dataset has too few Weekly Turns for an automatic score and a person must judge the picks. The pick stays only if at least one of the three was made.

We rejected three options. An agent that writes the whole Turn would repeat the work of the Friday job. A critical second read of the Turn would add text but choose no experiment. Offering an unmade pick again would break the rule of a different recipe each week.
