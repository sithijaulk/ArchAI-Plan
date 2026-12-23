import { apiClient } from '@/lib/api/client';
import {
  ClientRequirements,
  ManualSurveyData,
  GabGenMasterJson,
  GabGenRunOutput,
} from '../types';

export const gabGenExtendedApi = {
  getContext: async (projectId: string) => {
    const res = await apiClient.get(`/projects/${projectId}/gab-gen/context`);
    return res.data;
  },

  uploadSurvey: async (projectId: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/upload-survey`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    return res.data;
  },

  removeSurveyFile: async (projectId: string) => {
    const res = await apiClient.delete(`/projects/${projectId}/gab-gen/survey-file`);
    return res.data;
  },

  saveRequirements: async (projectId: string, req: ClientRequirements) => {
    const res = await apiClient.put(`/projects/${projectId}/gab-gen/requirements`, req);
    return res.data;
  },

  saveManualSurveyData: async (projectId: string, data: ManualSurveyData) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/manual-survey-data`, data);
    return res.data;
  },

  validateLand: async (projectId: string, data?: ManualSurveyData) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/validate-land`, data || null);
    return res.data;
  },

  getRegulatoryRules: async (allowResearchTest: boolean = false) => {
    const res = await apiClient.get(`/projects/dummy/gab-gen/regulatory-rules?allow_research_test=${allowResearchTest}`);
    return res.data;
  },

  loadTestFixture: async (projectId: string, fixtureName: string = 'standard_10_perch') => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/load-test-fixture?fixture_name=${fixtureName}`);
    return res.data;
  },

  generate: async (projectId: string, devTestMode: boolean = false): Promise<GabGenRunOutput> => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/generate?dev_test_mode=${devTestMode}`);
    return res.data;
  },

  getResult: async (projectId: string): Promise<GabGenMasterJson> => {
    const res = await apiClient.get(`/projects/${projectId}/gab-gen/result`);
    return res.data;
  },

  extractSurvey: async (projectId: string, pageNumber: number = 1, scale?: string, targetAreaSqm?: number) => {
    let url = `/projects/${projectId}/gab-gen/extract-survey?page_number=${pageNumber}`;
    if (scale) url += `&scale=${encodeURIComponent(scale)}`;
    if (targetAreaSqm) url += `&target_area_sqm=${targetAreaSqm}`;
    const res = await apiClient.post(url);
    return res.data;
  },

  scanSelectedLot: async (
    projectId: string,
    payload: {
      lot_corners: { x: number; y: number }[];
      road_edge_index: number;
      target_area_sqm: number;
      drawing_scale: string;
    }
  ) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/scan-selected-lot`, payload);
    return res.data;
  },

  editRoom: async (projectId: string, payload: { room_id: string; target_floor_id: string; polygon: { x: number; y: number }[] }) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/edit-room`, payload);
    return res.data;
  },

  removeRoom: async (projectId: string, roomId: string) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/remove-room`, { room_id: roomId });
    return res.data;
  },

  addRoom: async (projectId: string, targetFloorId: string, roomData: any) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/add-room`, {
      target_floor_id: targetFloorId,
      room_data: roomData,
    });
    return res.data;
  },

  getMasterJson: async (projectId: string): Promise<GabGenMasterJson> => {
    const res = await apiClient.get(`/projects/${projectId}/gab-gen/master-json`);
    return res.data;
  },

  getCandidates: async (projectId: string) => {
    const res = await apiClient.get(`/projects/${projectId}/gab-gen/candidates`);
    return res.data;
  },

  selectCandidate: async (projectId: string, candidateId: string) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/select-candidate`, {
      candidate_id: candidateId,
    });
    return res.data;
  },

  editDoor: async (projectId: string, payload: { door_id: string; target_floor_id: string; position: { x: number; y: number }; width_m?: number; swing_direction?: string }) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/edit-door`, payload);
    return res.data;
  },

  addDoor: async (projectId: string, payload: { target_floor_id: string; position: { x: number; y: number }; width_m?: number }) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/add-door`, payload);
    return res.data;
  },

  removeDoor: async (projectId: string, payload: { door_id: string; target_floor_id: string }) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/remove-door`, payload);
    return res.data;
  },

  editWindow: async (projectId: string, payload: { window_id: string; target_floor_id: string; position: { x: number; y: number }; width_m?: number; height_m?: number }) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/edit-window`, payload);
    return res.data;
  },

  addWindow: async (projectId: string, payload: { target_floor_id: string; position: { x: number; y: number }; width_m?: number; height_m?: number }) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/add-window`, payload);
    return res.data;
  },

  removeWindow: async (projectId: string, payload: { window_id: string; target_floor_id: string }) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/remove-window`, payload);
    return res.data;
  },

  changeRoof: async (projectId: string, payload: { roof_type: string; pitch_angle_deg?: number }) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/change-roof`, payload);
    return res.data;
  },

  undoEdit: async (projectId: string) => {
    const res = await apiClient.post(`/projects/${projectId}/gab-gen/undo-edit`);
    return res.data;
  },
};



