import { END, START, StateGraph } from "@langchain/langgraph";
import { WeekendPickAnnotation } from "../../state/weekendPickState.js";
import { callConvex } from "../../tools/convexTools.js";
import type { ToolCaller } from "../shared/audit.js";
import {
  createChoosePickNode,
  createFindClaimsNode,
  createLoadContextNode,
  createSavePickNode,
  createShortlistNode,
  type PickJudge,
  routeAfterChoice,
  type ShortlistJudge,
  summarizeNode,
  unlessStopped,
} from "./nodes.js";

export function buildWeekendPickGraph({
  callTool = callConvex,
  shortlistJudge,
  pickJudge,
}: {
  callTool?: ToolCaller;
  shortlistJudge?: ShortlistJudge;
  pickJudge?: PickJudge;
} = {}) {
  return new StateGraph(WeekendPickAnnotation)
    .addNode("load_context", createLoadContextNode(callTool))
    .addNode("shortlist", createShortlistNode(callTool, shortlistJudge))
    .addNode("find_claims", createFindClaimsNode(callTool))
    .addNode("choose_pick", createChoosePickNode(callTool, pickJudge))
    .addNode("save_pick", createSavePickNode(callTool))
    .addNode("summarize", summarizeNode)
    .addEdge(START, "load_context")
    .addConditionalEdges("load_context", unlessStopped("shortlist"), [
      "shortlist",
      "summarize",
    ])
    .addConditionalEdges("shortlist", unlessStopped("find_claims"), [
      "find_claims",
      "summarize",
    ])
    .addConditionalEdges("find_claims", unlessStopped("choose_pick"), [
      "choose_pick",
      "summarize",
    ])
    .addConditionalEdges("choose_pick", routeAfterChoice, [
      "choose_pick",
      "save_pick",
      "summarize",
    ])
    .addEdge("save_pick", "summarize")
    .addEdge("summarize", END)
    .compile();
}

export const graph = buildWeekendPickGraph();
