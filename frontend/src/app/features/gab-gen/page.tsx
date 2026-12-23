"use client";

import React, { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Compass,
  UploadCloud,
  Sliders,
  Map,
  Layers,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  FolderOpen,
  ArrowRight,
  FileJson,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { useProjectStore } from "@/store/projectStore";
import { gabGenExtendedApi } from "@/features/gab-gen/api";
import {
  ClientRequirements,
  ManualSurveyData,
  GabGenMasterJson,
} from "@/features/gab-gen/types";
import { SurveyUpload } from "@/features/gab-gen/components/input/SurveyUpload";
import { DeedLotTracer } from "@/features/gab-gen/components/input/DeedLotTracer";
import { RequirementsForm } from "@/features/gab-gen/components/input/RequirementsForm";
import { SurveyVerification } from "@/features/gab-gen/components/input/SurveyVerification";
import { BlueprintViewer } from "@/features/gab-gen/components/preview/BlueprintViewer";

type StudioStep = "upload" | "requirements" | "survey" | "blueprint";

const DEFAULT_REQUIREMENTS: ClientRequirements = {
  project_name: "New Residential Blueprint",
  building_type: "residential_house",
  declared_land_extent: 10.0,
  declared_land_unit: "perches",
  drawing_scale: "1:1000",
  storey_count: 2,
  bedroom_count: 3,
  master_bedroom_count: 1,
  bathroom_count: 2,
  attached_bathroom_count: 1,
  parking_capacity: 1,
  regulatory_context: {
    jurisdiction_id: "sri_lanka_uda_standard",
    district: "Colombo",
    local_authority_type: "municipal_council",
    road_width: 4.5,
  },
  rooms: [
    { id: "rm_liv", type: "living_room", quantity: 1, required: true, preferred_min_area: 22, floor_preference: "0", priority: "high", custom_name: "Living Room" },
    { id: "rm_din", type: "dining_area", quantity: 1, required: true, preferred_min_area: 14, floor_preference: "0", priority: "high", custom_name: "Dining Area" },
    { id: "rm_kit", type: "kitchen", quantity: 1, required: true, preferred_min_area: 12, floor_preference: "0", priority: "high", custom_name: "Kitchen" },
    { id: "rm_mb", type: "master_bedroom", quantity: 1, required: true, preferred_min_area: 16, floor_preference: "1", priority: "high", custom_name: "Master Bedroom" },
    { id: "rm_ab", type: "attached_bathroom", quantity: 1, required: true, preferred_min_area: 4.5, floor_preference: "1", priority: "high", custom_name: "Attached Bathroom" },
    { id: "rm_b2", type: "bedroom", quantity: 2, required: true, preferred_min_area: 12, floor_preference: "1", priority: "medium", custom_name: "Bedroom" },
    { id: "rm_cb", type: "common_bathroom", quantity: 1, required: true, preferred_min_area: 3.5, floor_preference: "0", priority: "high", custom_name: "Common Bathroom" },
  ],
  adjacencies: [],
};

const DEFAULT_SURVEY: ManualSurveyData = {
  north_angle: 0,
  north_angle_origin: "default_unknown",
  drawing_scale: "1:1000",
  source: "manual",
  selected_page_number: 1,
  total_pages: 1,
  edges: [],
};

const formatApiError = (err: any, fallback: string): string => {
  const detail = err?.response?.data?.detail;
  if (!detail) return fallback;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail.map((d: any) => (typeof d === "string" ? d : d?.msg || JSON.stringify(d))).join(" • ");
  }
  return detail?.msg || JSON.stringify(detail);
};

export default function GabGenCadStudioPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const storeProjectId = useProjectStore((s) => s.projectId);
  const storeProjectName = useProjectStore((s) => s.projectName);
  const updateStoreMasterJson = useProjectStore((s) => s.updateMasterJson);
  const createStoreProject = useProjectStore((s) => s.createProject);

  const urlProjectId = searchParams.get("projectId") || searchParams.get("project_id") || "";
  const [projectId, setProjectId] = useState<string>(urlProjectId || storeProjectId || "");
  const [projectName, setProjectName] = useState<string>(storeProjectName || "New Residential Blueprint");
  const [activeStep, setActiveStep] = useState<StudioStep>("upload");
  const [uploadedFileMeta, setUploadedFileMeta] = useState<any>(null);
  const [requirements, setRequirements] = useState<ClientRequirements>(DEFAULT_REQUIREMENTS);
  const [surveyData, setSurveyData] = useState<ManualSurveyData>(DEFAULT_SURVEY);
  const [masterJson, setMasterJson] = useState<GabGenMasterJson | null>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [isSavingReq, setIsSavingReq] = useState(false);
  const [isSavingSurvey, setIsSavingSurvey] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Strictly bind ONLY to the active project created via Start Project (storeProjectId) or explicit URL param.
  // NEVER auto-load old projects from /projects for normal users!
  useEffect(() => {
    const resolved = urlProjectId || storeProjectId || "";
    if (resolved !== projectId) {
      setProjectId(resolved);
      setUploadedFileMeta(null);
      setMasterJson(null);
      setSurveyData(DEFAULT_SURVEY);
      setActiveStep("upload");
      setBannerError(null);
      setBannerSuccess(null);
    }
    if (storeProjectName) {
      setProjectName(storeProjectName);
      setRequirements((prev) => ({ ...prev, project_name: storeProjectName }));
    }
  }, [urlProjectId, storeProjectId, storeProjectName]);

  // Load ONLY this active project's context when projectId changes
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    gabGenExtendedApi
      .getContext(projectId)
      .then((ctx) => {
        if (cancelled) return;
        if (ctx?.project_name) {
          setProjectName(ctx.project_name);
          setRequirements((prev) => ({ ...prev, project_name: ctx.project_name }));
        }
        setUploadedFileMeta(ctx?.input_metadata?.source_file || null);
        if (ctx?.client_requirements && Object.keys(ctx.client_requirements).length > 0) {
          setRequirements((prev) => ({
            ...prev,
            ...ctx.client_requirements,
            project_name: ctx?.project_name || prev.project_name,
          }));
        }
        if (ctx?.survey_extraction?.edges?.length >= 3) {
          setSurveyData(ctx.survey_extraction);
        }
      })
      .catch(() => {});

    gabGenExtendedApi
      .getMasterJson(projectId)
      .then((mj) => {
        if (cancelled) return;
        if (mj?.floor_plan?.floors?.length) setMasterJson(mj);
        else setMasterJson(null);
      })
      .catch(() => {
        if (!cancelled) setMasterJson(null);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const ensureActiveProjectId = async (): Promise<string | null> => {
    const existing = projectId || useProjectStore.getState().projectId;
    if (existing) return existing;
    try {
      await createStoreProject(requirements.project_name || projectName || "New Residential Blueprint");
      const createdId = useProjectStore.getState().projectId;
      if (createdId) {
        setProjectId(createdId);
        return createdId;
      }
    } catch {
      // fall through
    }
    return null;
  };

  const handleUploadFile = async (file: File) => {
    setIsUploading(true);
    setBannerError(null);
    const activeId = await ensureActiveProjectId();
    if (!activeId) {
      setIsUploading(false);
      setBannerError("Could not initialize active project. Please check backend connection.");
      return;
    }
    try {
      const res = await gabGenExtendedApi.uploadSurvey(activeId, file);
      setUploadedFileMeta(res.file_metadata);
      setBannerSuccess("Deed/Survey plan uploaded. Mark your Lot corners & Road Face below!");
    } catch (err: any) {
      setBannerError(formatApiError(err, "Upload failed."));
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemoveFile = async () => {
    if (!projectId) return;
    await gabGenExtendedApi.removeSurveyFile(projectId).catch(() => {});
    setUploadedFileMeta(null);
  };

  const handleSaveRequirements = async () => {
    if (!projectId) return;
    setIsSavingReq(true);
    setBannerError(null);
    try {
      await gabGenExtendedApi.saveRequirements(projectId, requirements);
      setBannerSuccess("Jurisdiction, UDA settings & Room Programme saved.");
    } catch (err: any) {
      setBannerError(formatApiError(err, "Failed to save requirements."));
    } finally {
      setIsSavingReq(false);
    }
  };

  const handleSaveSurvey = async () => {
    if (!projectId) return;
    setIsSavingSurvey(true);
    setBannerError(null);
    try {
      await gabGenExtendedApi.saveManualSurveyData(projectId, surveyData);
      setBannerSuccess("Exact land boundaries & North angle saved.");
    } catch (err: any) {
      setBannerError(formatApiError(err, "Failed to save boundaries."));
    } finally {
      setIsSavingSurvey(false);
    }
  };

  const handleGenerateBlueprint = async () => {
    if (!projectId) {
      setBannerError("Please select a project first.");
      return;
    }
    setIsGenerating(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await gabGenExtendedApi.saveRequirements(projectId, requirements);
      await gabGenExtendedApi.saveManualSurveyData(projectId, surveyData);
      const out = await gabGenExtendedApi.generate(projectId, false);
      if (out?.master_json) {
        setMasterJson(out.master_json);
        updateStoreMasterJson(out.master_json as any);
        setActiveStep("blueprint");
        setBannerSuccess("Architectural CAD Blueprint generated with CubiCasa5K Neural Generator + UDA Constraints!");
      }
    } catch (err: any) {
      setBannerError(formatApiError(err, "Generation failed."));
    } finally {
      setIsGenerating(false);
    }
  };

  const steps: { id: StudioStep; num: string; label: string; icon: React.ReactNode }[] = [
    { id: "upload", num: "01", label: "Deed & Lot Tracer", icon: <UploadCloud className="w-4 h-4" /> },
    { id: "requirements", num: "02", label: "UDA & Room Program", icon: <Sliders className="w-4 h-4" /> },
    { id: "survey", num: "03", label: "Boundaries & OCR", icon: <Map className="w-4 h-4" /> },
    { id: "blueprint", num: "04", label: "2D CAD & 3D Studio", icon: <Layers className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 flex flex-col">
      {/* Modern Architectural CAD Topbar */}
      <header className="sticky top-0 z-30 bg-[#0b1220]/95 backdrop-blur border-b border-slate-800 px-4 lg:px-6 py-3">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400">
              <Compass className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">
                GAB-Gen Architectural CAD Studio
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-lg px-3 h-9">
              <FolderOpen className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="text-xs font-semibold text-slate-100 truncate max-w-[220px]">
                {projectName}
              </span>
            </div>

            <Button
              onClick={handleGenerateBlueprint}
              disabled={isGenerating || !projectId}
              size="sm"
              className="h-9 px-4 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold gap-1.5"
            >
              {isGenerating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {isGenerating ? "Generating CAD..." : "Generate Blueprint"}
            </Button>
          </div>
        </div>
      </header>

      {/* 4-Step Visual Progress Bar */}
      <div className="bg-[#0a101d] border-b border-slate-800/80 px-4 lg:px-6 py-2.5">
        <div className="max-w-[1600px] mx-auto grid grid-cols-2 lg:grid-cols-4 gap-2">
          {steps.map((s) => {
            const active = activeStep === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveStep(s.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left transition-all ${
                  active
                    ? "bg-cyan-500/15 border-cyan-500/50 text-cyan-300 shadow-sm"
                    : "bg-slate-900/50 border-slate-800 text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${active ? "bg-cyan-500 text-slate-950" : "bg-slate-800 text-slate-400"}`}>
                  {s.num}
                </span>
                {s.icon}
                <span className="text-xs font-semibold truncate">{s.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Status Alerts */}
      {(bannerError || bannerSuccess) && (
        <div className="max-w-[1600px] w-full mx-auto px-4 lg:px-6 pt-3">
          {bannerError && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{bannerError}</span>
            </div>
          )}
          {bannerSuccess && !bannerError && (
            <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{bannerSuccess}</span>
            </div>
          )}
        </div>
      )}

      {/* Main Studio Workspace */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-4 lg:p-6">
        {activeStep === "blueprint" ? (
          <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4">
            {masterJson ? (
              <div className="space-y-4">
                <BlueprintViewer
                  data={masterJson}
                  projectId={projectId}
                  projectName={projectName || "Architectural Blueprint"}
                  onUpdate={(updated) => setMasterJson(updated)}
                />
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
                  <div className="flex items-center gap-2 text-xs text-emerald-400">
                    <FileJson className="w-4 h-4" />
                    <span>Vectorized Centralized Master JSON synced & ready for downstream components</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      onClick={() => router.push(`/features/vsai-rectifier?projectId=${projectId}`)}
                      size="sm"
                      className="h-9 px-4 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold gap-1.5"
                    >
                      Component 2 (VSAI-Rectifier) <ArrowRight className="w-4 h-4" />
                    </Button>
                    <Button
                      onClick={() => router.push(`/features/esai-engine?projectId=${projectId}`)}
                      size="sm"
                      className="h-9 px-4 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold gap-1.5"
                    >
                      Component 3 (ESAI Interior) <ArrowRight className="w-4 h-4" />
                    </Button>
                    <Button
                      onClick={() => router.push(`/features/elia-engine?projectId=${projectId}`)}
                      size="sm"
                      className="h-9 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold gap-1.5"
                    >
                      Component 4 (ELIA Landscape) <ArrowRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-20 text-center space-y-3">
                <Layers className="w-10 h-10 text-slate-600 mx-auto" />
                <p className="text-sm text-slate-400">No blueprint generated yet for this project.</p>
                <Button onClick={handleGenerateBlueprint} disabled={isGenerating || !projectId} size="sm">
                  <Sparkles className="w-4 h-4 mr-1.5" /> Generate Architectural Blueprint Now
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Left Workspace: Active Step Form */}
            <div className="xl:col-span-7 bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-4">
              {activeStep === "upload" && (
                <>
                  <SurveyUpload
                    uploadedMeta={uploadedFileMeta}
                    isUploading={isUploading}
                    onUploadSuccess={setUploadedFileMeta}
                    onUploadFile={handleUploadFile}
                    onRemoveFile={handleRemoveFile}
                  />
                  {uploadedFileMeta?.file_path && !String(uploadedFileMeta.original_filename || "").toLowerCase().endsWith(".pdf") && (
                    <DeedLotTracer
                      projectId={projectId}
                      imageUrl={`http://localhost:8000${uploadedFileMeta.file_path}`}
                      declaredExtent={Number(requirements.declared_land_extent) || 10}
                      declaredUnit={requirements.declared_land_unit || "perches"}
                      drawingScale={requirements.drawing_scale || surveyData.drawing_scale || "1:1000"}
                      onExtentChange={(val, unit) =>
                        setRequirements((prev) => ({
                          ...prev,
                          declared_land_extent: val,
                          declared_land_unit: unit as any,
                        }))
                      }
                      onScaleChange={(scale) => {
                        setRequirements((prev) => ({ ...prev, drawing_scale: scale }));
                        setSurveyData((prev) => ({ ...prev, drawing_scale: scale }));
                      }}
                      onApplyTracedEdges={(edges, northAngle) => {
                        setSurveyData((prev) => ({
                          ...prev,
                          edges,
                          north_angle: northAngle,
                          north_angle_origin: "user",
                          source: "manual",
                        }));
                        setBannerSuccess("Lot traced & calibrated with 0mm area error! Proceed to Step 2 or 3.");
                      }}
                    />
                  )}
                  <div className="flex justify-end pt-2">
                    <Button size="sm" onClick={() => setActiveStep("requirements")}>
                      Next: UDA & Room Programme →
                    </Button>
                  </div>
                </>
              )}

              {activeStep === "requirements" && (
                <>
                  <RequirementsForm
                    requirements={requirements}
                    onChange={setRequirements}
                    onSave={handleSaveRequirements}
                    isSaving={isSavingReq}
                  />
                  <div className="flex justify-between pt-2">
                    <Button size="sm" variant="outline" onClick={() => setActiveStep("upload")}>
                      ← Back: Deed Upload
                    </Button>
                    <Button size="sm" onClick={() => setActiveStep("survey")}>
                      Next: Verify Boundaries →
                    </Button>
                  </div>
                </>
              )}

              {activeStep === "survey" && (
                <>
                  <SurveyVerification
                    projectId={projectId}
                    surveyData={surveyData}
                    onChange={setSurveyData}
                    onSave={handleSaveSurvey}
                    isSaving={isSavingSurvey}
                    requirements={requirements}
                  />
                  <div className="flex justify-between pt-2">
                    <Button size="sm" variant="outline" onClick={() => setActiveStep("requirements")}>
                      ← Back: Room Programme
                    </Button>
                    <Button size="sm" onClick={handleGenerateBlueprint} disabled={isGenerating} className="bg-cyan-500 text-slate-950 hover:bg-cyan-400 font-semibold">
                      <Sparkles className="w-4 h-4 mr-1.5" /> Generate 2D CAD & 3D Blueprint
                    </Button>
                  </div>
                </>
              )}
            </div>

            {/* Right Live CAD Preview & Summary Panel */}
            <div className="xl:col-span-5 bg-[#0b1220] border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                <span className="text-xs font-mono font-bold text-cyan-400 uppercase tracking-wider">
                  Live Blueprint Preview
                </span>
                {masterJson && (
                  <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setActiveStep("blueprint")}>
                    Open Full-Screen CAD Studio →
                  </Button>
                )}
              </div>

              {masterJson ? (
                <BlueprintViewer
                  data={masterJson}
                  projectId={projectId}
                  projectName={projectName || "Architectural Blueprint"}
                  onUpdate={(updated) => setMasterJson(updated)}
                />
              ) : (
                <div className="flex-1 min-h-[380px] rounded-xl bg-[#070b14] border border-dashed border-slate-800 flex flex-col items-center justify-center p-6 text-center space-y-2">
                  <Compass className="w-10 h-10 text-cyan-500/40" />
                  <p className="text-sm font-semibold text-slate-300">Architectural CAD Canvas Ready</p>
                  <p className="text-xs text-slate-500 max-w-xs">
                    Upload your deed, trace your Lot & Road Face, set UDA & Room requirements, then click{" "}
                    <strong className="text-cyan-400">Generate Blueprint</strong> to view your 2D CAD & 3D plan here.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
