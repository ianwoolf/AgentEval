import { createFileRoute } from "@tanstack/react-router";
import { DatasetsPage } from "@/features/evaluation-workbench/datasets-page";
import { EvaluationDatasetsPage } from "@/features/evaluation-workbench/evaluation-datasets-page";
import { useState } from "react";
import { Tabs } from "@/features/evaluation-workbench/ui";
export const Route = createFileRoute("/$projectId/evaluation/datasets/")({
  component: DatasetWorkspace,
});

function DatasetWorkspace() {
  const [tab,setTab]=useState("Datasets");
  return <>
    <Tabs items={["Datasets","Benchmarks"]} active={tab} onChange={setTab}/>
    {tab==="Benchmarks"?<DatasetsPage benchmarkLabels/>:<EvaluationDatasetsPage/>}
  </>;
}
