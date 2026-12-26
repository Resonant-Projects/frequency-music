import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import type { Doc } from "../../../convex/_generated/dataModel";
import "../../src/index.css";
import "../../styled-system/styles.css";
import {
  type RecoverySource,
  SourceRecovery,
} from "../../src/components/source-recovery";
import { CampaignCard } from "../../src/routes/weekly-turns";
import {
  calls,
  setCalls,
  setSourceVersion,
  sourceVersion,
} from "./forms-convex-fixture";

const [notice, setNotice] = createSignal("");
const [campaignStatus, setCampaignStatus] = createSignal<
  "active" | "paused" | "completed"
>("active");
const [campaignTitle, setCampaignTitle] = createSignal("Synthetic campaign");
const [campaignVersion, setCampaignVersion] = createSignal(1);
let heldSave: Promise<void> | undefined;
let finishSave = () => {};
const source = () =>
  ({
    _id: "source-one",
    title: "Synthetic source",
    type: "url",
    status: "review_needed",
    blockedReason: "no_text",
    updatedAt: sourceVersion(),
  }) as unknown as RecoverySource;
const campaign = () =>
  ({
    _id: "campaign-one",
    title: campaignTitle(),
    question: "Synthetic question",
    status: campaignStatus(),
    thesisIds: [],
    updatedAt: campaignVersion(),
  }) as unknown as Doc<"campaigns">;

render(
  () => (
    <>
      <button onClick={() => setSourceVersion((version) => version + 1)}>
        Change source elsewhere
      </button>
      <button
        onClick={() => {
          setCampaignStatus("paused");
          setCampaignVersion((version) => version + 1);
        }}
      >
        Pause campaign elsewhere
      </button>
      <button onClick={() => setCampaignVersion((version) => version + 1)}>
        Push campaign update
      </button>
      <button
        onClick={() => {
          setCampaignTitle("Renamed elsewhere");
          setCampaignVersion((version) => version + 1);
        }}
      >
        Rename campaign elsewhere
      </button>
      <button
        onClick={() => {
          heldSave = new Promise((resolve) => {
            finishSave = resolve;
          });
        }}
      >
        Hold campaign saves
      </button>
      <button onClick={() => finishSave()}>Finish campaign save</button>
      <output aria-label="Calls">{JSON.stringify(calls())}</output>
      <p>{notice()}</p>
      <SourceRecovery
        source={source()}
        pending={false}
        onNotice={setNotice}
        onPending={() => {}}
      />
      <CampaignCard
        campaign={campaign()}
        thesisTitleById={new Map()}
        onActivate={async () => {
          flush(() => {
            setCampaignStatus("active");
            setCampaignVersion((version) => version + 1);
          });
          await heldSave;
        }}
        onCreateRecap={async (id) => {
          setCalls((previous) => [
            ...previous,
            { name: "campaigns:recap", args: { id } },
          ]);
        }}
        onSave={async (args) => {
          setCalls((previous) => [
            ...previous,
            { name: "campaigns:update", args },
          ]);
          // Convex pushes the changed row before the mutation resolves.
          flush(() => {
            setCampaignTitle(args.title);
            if (args.status) setCampaignStatus(args.status);
            setCampaignVersion((version) => version + 1);
          });
          await heldSave;
        }}
      />
    </>
  ),
  document.getElementById("app")!,
);
