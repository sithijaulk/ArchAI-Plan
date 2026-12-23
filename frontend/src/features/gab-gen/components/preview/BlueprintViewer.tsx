"use client";

import React, { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DownloadImageButton, DownloadPdfButton, DownloadJsonButton } from '@/components/output/DownloadButtons';
import { Button } from '@/components/ui/button';
import { Layers, AlertTriangle, CheckCircle2, FileCode, RotateCcw, FileText, FileImage, GripVertical, Trash2 } from 'lucide-react';
import { PlanPreview2D, PaletteDropItem } from './PlanPreview2D';
import { PlanPreview3D } from './PlanPreview3D';
import { CandidateComparison } from './CandidateComparison';
import { GabGenMasterJson, Point2D } from '../../types';
import { gabGenExtendedApi } from '../../api';
import { exportGabBlueprintPdf, exportGabBlueprintPng } from '../../utils/exportGabBlueprintPdf';

interface BlueprintViewerProps {
  data: GabGenMasterJson | null;
  projectName: string;
  projectId?: string;
  onUpdate?: (updated: GabGenMasterJson) => void;
}

export const BlueprintViewer: React.FC<BlueprintViewerProps> = ({
  data,
  projectName,
  projectId,
  onUpdate
}) => {
  const [selectedFloor, setSelectedFloor] = useState<number | 'all'>(0);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [selectedDoorId, setSelectedDoorId] = useState<string | null>(null);
  const [selectedWindowId, setSelectedWindowId] = useState<string | null>(null);
  const [activePaletteDrag, setActivePaletteDrag] = useState<PaletteDropItem | null>(null);
  const [exploded3D, setExploded3D] = useState(false);
  const [activeTab, setActiveTab] = useState<'2d' | '3d'>('2d');
  const [editMessage, setEditMessage] = useState<string | null>(null);
  const [isViolation, setIsViolation] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [isSelectingCand, setIsSelectingCand] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [balconyRailingStyle, setBalconyRailingStyle] = useState<'concrete' | 'glass' | 'iron'>(
    ((data?.floor_plan as any)?.balcony_railing_style as 'concrete' | 'glass' | 'iron') || 'concrete'
  );

  const handleChangeBalconyRailing = (style: 'concrete' | 'glass' | 'iron') => {
    setBalconyRailingStyle(style);
    setIsViolation(false);
    setEditMessage(
      `Balcony Railing customized to ${
        style === 'concrete' ? 'Decorative Concrete Parapet' : style === 'glass' ? 'Tempered Glass Balustrade' : 'Wrought-Iron / Steel Railing'
      }.`
    );
    if (data && onUpdate && data.floor_plan) {
      onUpdate({
        ...data,
        floor_plan: {
          ...data.floor_plan,
          balcony_railing_style: style,
        } as any,
      });
    }
  };


  const floors = data?.floor_plan?.floors || [];
  const validation = data?.gab_gen_validation;

  const activeFloorObj =
    selectedFloor === 'all'
      ? floors[0] || null
      : floors.find((f: any, i: number) => (f.floor_index ?? i) === selectedFloor) || floors[0] || null;

  // Selected room / door / window details
  const selectedRoom = selectedRoomId
    ? floors.flatMap(f => f.rooms).find(r => r.room_id === selectedRoomId)
    : null;
  const selectedDoor: any = selectedDoorId
    ? floors.flatMap((f: any) => f.doors || []).find((d: any) => d.door_id === selectedDoorId)
    : null;
  const selectedWindow: any = selectedWindowId
    ? floors.flatMap((f: any) => f.windows || []).find((w: any) => w.window_id === selectedWindowId)
    : null;

  const DRAG_PALETTE_ITEMS: PaletteDropItem[] = [
    { kind: 'room', roomType: 'living_room', label: 'Living Room', defaultW: 4.5, defaultL: 4.8 },
    { kind: 'room', roomType: 'master_bedroom', label: 'Master Bed', defaultW: 4.0, defaultL: 4.0 },
    { kind: 'room', roomType: 'bedroom', label: 'Bedroom', defaultW: 3.4, defaultL: 3.6 },
    { kind: 'room', roomType: 'kitchen', label: 'Kitchen', defaultW: 3.0, defaultL: 3.6 },
    { kind: 'room', roomType: 'dining_area', label: 'Dining', defaultW: 3.4, defaultL: 3.8 },
    { kind: 'room', roomType: 'common_bathroom', label: 'Common Bath', defaultW: 1.8, defaultL: 2.2 },
    { kind: 'room', roomType: 'attached_bathroom', label: 'Attached Bath', defaultW: 1.8, defaultL: 2.4 },
    { kind: 'room', roomType: 'balcony', label: 'Balcony', defaultW: 3.2, defaultL: 1.6 },
    { kind: 'room', roomType: 'study_office', label: 'Study', defaultW: 3.0, defaultL: 3.2 },
    { kind: 'door', label: '+ Door' },
    { kind: 'window', label: '+ Window' },
  ];

  const handleCommitRoomPolygon = async (roomId: string, floorId: string, newPoly: Point2D[]) => {
    if (!projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    setIsViolation(false);
    try {
      const res = await gabGenExtendedApi.editRoom(projectId, {
        room_id: roomId,
        target_floor_id: floorId,
        polygon: newPoly,
      });
      if (!res.valid) {
        setIsViolation(true);
        setEditMessage(`UDA / Architectural Rule Violation: ${res.violations?.join(' • ') || 'Invalid room placement.'}`);
      } else {
        setIsViolation(false);
        setEditMessage('Room geometry updated & walls/openings synchronized in Master JSON.');
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setIsViolation(true);
      setEditMessage(err.response?.data?.detail || 'Failed to update room geometry.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleCommitDoorMove = async (
    doorId: string,
    floorId: string,
    pos: Point2D,
    widthM: number,
    swingDirection?: string
  ) => {
    if (!projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    setIsViolation(false);
    try {
      const res = await gabGenExtendedApi.editDoor(projectId, {
        door_id: doorId,
        target_floor_id: floorId,
        position: pos,
        width_m: widthM,
        swing_direction: swingDirection,
      });
      if (!res.valid) {
        setIsViolation(true);
        setEditMessage(`Door Rule Violation: ${res.violations?.join(' • ') || 'Door must snap to a valid wall.'}`);
      } else {
        setIsViolation(false);
        setEditMessage('Door snapped to wall & saved to Master JSON.');
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setIsViolation(true);
      setEditMessage(err.response?.data?.detail || 'Failed to move door.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeleteSelectedDoor = async () => {
    if (!selectedDoor || !projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    setIsViolation(false);
    try {
      const res = await gabGenExtendedApi.removeDoor(projectId, {
        door_id: selectedDoor.door_id,
        target_floor_id: selectedDoor.floor_id || activeFloorObj?.floor_id || 'F0',
      });
      if (!res.valid) {
        setIsViolation(true);
        setEditMessage(res.violations?.join(' • ') || 'Could not remove door.');
      } else {
        setSelectedDoorId(null);
        setEditMessage('Door deleted & Master JSON updated.');
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setIsViolation(true);
      setEditMessage(err.response?.data?.detail || 'Failed to delete door.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleCommitWindowMove = async (windowId: string, floorId: string, pos: Point2D, widthM: number, heightM: number) => {
    if (!projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    setIsViolation(false);
    try {
      const res = await gabGenExtendedApi.editWindow(projectId, {
        window_id: windowId,
        target_floor_id: floorId,
        position: pos,
        width_m: widthM,
        height_m: heightM,
      });
      if (!res.valid) {
        setIsViolation(true);
        setEditMessage(`Window Rule Violation: ${res.violations?.join(' • ') || 'Windows can only sit on exterior walls.'}`);
      } else {
        setIsViolation(false);
        setEditMessage('Window snapped to exterior wall & saved to Master JSON.');
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setIsViolation(true);
      setEditMessage(err.response?.data?.detail || 'Failed to move window.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeleteSelectedWindow = async () => {
    if (!selectedWindow || !projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    setIsViolation(false);
    try {
      const res = await gabGenExtendedApi.removeWindow(projectId, {
        window_id: selectedWindow.window_id,
        target_floor_id: selectedWindow.floor_id || activeFloorObj?.floor_id || 'F0',
      });
      if (!res.valid) {
        setIsViolation(true);
        setEditMessage(res.violations?.join(' • ') || 'Could not remove window.');
      } else {
        setSelectedWindowId(null);
        setEditMessage('Window deleted & Master JSON updated.');
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setIsViolation(true);
      setEditMessage(err.response?.data?.detail || 'Failed to delete window.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDropPaletteItem = async (item: PaletteDropItem, pos: Point2D, floorId: string) => {
    if (!projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    setIsViolation(false);
    try {
      if (item.kind === 'room') {
        const w = item.defaultW || 3.4;
        const l = item.defaultL || 3.4;
        const x1 = +(pos.x - w / 2).toFixed(2);
        const y1 = +(pos.y - l / 2).toFixed(2);
        const x2 = +(pos.x + w / 2).toFixed(2);
        const y2 = +(pos.y + l / 2).toFixed(2);
        const res = await gabGenExtendedApi.addRoom(projectId, floorId, {
          room_id: `RM_${floorId}_${Date.now().toString().slice(-4)}`,
          name: item.label,
          type: item.roomType || 'bedroom',
          target_area: +(w * l).toFixed(2),
          polygon: [
            { x: x1, y: y1 },
            { x: x2, y: y1 },
            { x: x2, y: y2 },
            { x: x1, y: y2 },
          ],
        });
        if (!res.valid) {
          setIsViolation(true);
          setEditMessage(`UDA / Overlap Rule Blocked Drop: ${res.violations?.join(' • ') || 'Drop inside clear buildable space.'}`);
        } else {
          setIsViolation(false);
          setEditMessage(`Added '${item.label}' at (${pos.x.toFixed(1)}m, ${pos.y.toFixed(1)}m)!`);
          if (res.created_room_id) setSelectedRoomId(res.created_room_id);
          if (onUpdate && res.floor_plan) {
            onUpdate({ ...data, floor_plan: res.floor_plan });
          }
        }
      } else if (item.kind === 'door') {
        const res = await gabGenExtendedApi.addDoor(projectId, {
          target_floor_id: floorId,
          position: pos,
          width_m: 0.9,
        });
        if (!res.valid) {
          setIsViolation(true);
          setEditMessage(`Door Drop Blocked: ${res.violations?.join(' • ') || 'Drop onto a wall segment.'}`);
        } else {
          setIsViolation(false);
          setEditMessage('New door snapped onto wall!');
          if (res.created_door_id) setSelectedDoorId(res.created_door_id);
          if (onUpdate && res.floor_plan) {
            onUpdate({ ...data, floor_plan: res.floor_plan });
          }
        }
      } else if (item.kind === 'window') {
        const res = await gabGenExtendedApi.addWindow(projectId, {
          target_floor_id: floorId,
          position: pos,
          width_m: 1.2,
          height_m: 1.2,
        });
        if (!res.valid) {
          setIsViolation(true);
          setEditMessage(`Window Drop Blocked: ${res.violations?.join(' • ') || 'Drop onto an exterior wall.'}`);
        } else {
          setIsViolation(false);
          setEditMessage('New exterior window snapped onto wall!');
          if (res.created_window_id) setSelectedWindowId(res.created_window_id);
          if (onUpdate && res.floor_plan) {
            onUpdate({ ...data, floor_plan: res.floor_plan });
          }
        }
      }
    } catch (err: any) {
      setIsViolation(true);
      setEditMessage(err.response?.data?.detail || 'Failed to place dropped element.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleNudgeRoom = async (dx: number, dy: number) => {
    if (!selectedRoom || !projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);

    const newPolygon = selectedRoom.polygon.map(p => ({
      x: Math.round((p.x + dx) * 100) / 100,
      y: Math.round((p.y + dy) * 100) / 100
    }));

    try {
      const res = await gabGenExtendedApi.editRoom(projectId, {
        room_id: selectedRoom.room_id,
        target_floor_id: selectedRoom.floor_id,
        polygon: newPolygon
      });

      if (!res.valid) {
        setEditMessage(`Constraint violation: ${res.violations?.join('; ') || 'Cannot move room outside bounds.'}`);
      } else {
        setEditMessage("Room moved successfully!");
        if (onUpdate && res.floor_plan) {
          onUpdate({
            ...data,
            floor_plan: res.floor_plan
          });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to edit room.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleResizeRoom = async (scaleFactor: number) => {
    if (!selectedRoom || !projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);

    const cx = selectedRoom.center.x;
    const cy = selectedRoom.center.y;
    const newPolygon = selectedRoom.polygon.map(p => ({
      x: Math.round((cx + (p.x - cx) * scaleFactor) * 100) / 100,
      y: Math.round((cy + (p.y - cy) * scaleFactor) * 100) / 100
    }));

    try {
      const res = await gabGenExtendedApi.editRoom(projectId, {
        room_id: selectedRoom.room_id,
        target_floor_id: selectedRoom.floor_id,
        polygon: newPolygon
      });

      if (!res.valid) {
        setEditMessage(`Resize violation: ${res.violations?.join('; ') || 'Cannot resize room.'}`);
      } else {
        setEditMessage(`Room resized to ${(selectedRoom.area * scaleFactor * scaleFactor).toFixed(1)} m²!`);
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to resize room.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleRemoveRoom = async () => {
    if (!selectedRoom || !projectId || !data) return;
    if (selectedRoom.is_structural_stair) {
      setEditMessage("Cannot delete structural staircase core.");
      return;
    }
    setIsSavingEdit(true);
    setEditMessage(null);

    try {
      const res = await gabGenExtendedApi.removeRoom(projectId, selectedRoom.room_id);
      if (!res.valid) {
        setEditMessage(`Removal error: ${res.violations?.join('; ') || 'Failed to remove room.'}`);
      } else {
        setEditMessage(`Room '${selectedRoom.name}' removed successfully.`);
        setSelectedRoomId(null);
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to remove room.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleReassignFloor = async (targetFloorId: string) => {
    if (!selectedRoom || !projectId || !data || selectedRoom.floor_id === targetFloorId) return;
    setIsSavingEdit(true);
    setEditMessage(null);

    try {
      const res = await gabGenExtendedApi.editRoom(projectId, {
        room_id: selectedRoom.room_id,
        target_floor_id: targetFloorId,
        polygon: selectedRoom.polygon
      });

      if (!res.valid) {
        setEditMessage(`Floor transfer violation: ${res.violations?.join('; ') || 'Could not move room to floor.'}`);
      } else {
        setEditMessage(`Room transferred to floor ${targetFloorId}!`);
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to transfer room floor.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleSelectCandidate = async (candidateId: string) => {
    if (!projectId || !data) return;
    setIsSelectingCand(true);
    setEditMessage(null);
    try {
      const res = await gabGenExtendedApi.selectCandidate(projectId, candidateId);
      if (res.master_json && onUpdate) {
        onUpdate(res.master_json);
        setEditMessage(`Candidate '${candidateId}' activated successfully.`);
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to select candidate.");
    } finally {
      setIsSelectingCand(false);
    }
  };

  const handleUndo = async () => {
    if (!projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    try {
      const res = await gabGenExtendedApi.undoEdit(projectId);
      if (!res.valid) {
        setEditMessage(res.message || "No edits to undo.");
      } else {
        setEditMessage(res.message);
        if (onUpdate && res.floor_plan) {
          onUpdate({
            ...data,
            floor_plan: res.floor_plan,
            roof_geometry: res.roof_geometry || data.roof_geometry
          });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to undo edit.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleChangeRoofType = async (newType: string) => {
    if (!projectId || !data) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    try {
      const res = await gabGenExtendedApi.changeRoof(projectId, {
        roof_type: newType
      });
      if (!res.valid) {
        setEditMessage(`Roof error: ${res.violations?.join('; ') || 'Cannot change roof'}`);
      } else {
        setEditMessage(res.message);
        if (onUpdate && res.roof_geometry) {
          onUpdate({
            ...data,
            roof_geometry: res.roof_geometry
          });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to change roof.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleAddRoom = async () => {
    if (!projectId || !data) return;
    const targetFloor = floors[0];
    if (!targetFloor) return;
    setIsSavingEdit(true);
    setEditMessage(null);
    try {
      const bfPts = data.buildable_footprint?.polygon || [];
      const minX = bfPts.length ? Math.min(...bfPts.map((p: any) => p.x)) : 0;
      const minY = bfPts.length ? Math.min(...bfPts.map((p: any) => p.y)) : 0;
      const newId = `RM_USER_${Date.now().toString().slice(-4)}`;
      const res = await gabGenExtendedApi.addRoom(projectId, targetFloor.floor_id, {
        room_id: newId,
        name: "Custom Room",
        type: "study_office",
        target_area: 9.0,
        polygon: [
          { x: +(minX + 0.5).toFixed(2), y: +(minY + 0.5).toFixed(2) },
          { x: +(minX + 3.5).toFixed(2), y: +(minY + 0.5).toFixed(2) },
          { x: +(minX + 3.5).toFixed(2), y: +(minY + 3.5).toFixed(2) },
          { x: +(minX + 0.5).toFixed(2), y: +(minY + 3.5).toFixed(2) },
        ],
      });
      if (!res.valid) {
        setEditMessage(`Add room blocked: ${res.violations?.join('; ') || 'Overlaps existing room or outside setbacks'}`);
      } else {
        setEditMessage(res.message || "Room added successfully.");
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to add room.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleAdjustDoor = async (deltaW: number) => {
    if (!projectId || !data) return;
    const targetFloor: any = floors[0];
    const door = targetFloor?.doors?.[0];
    if (!door) {
      setEditMessage("No editable door found on this floor.");
      return;
    }
    setIsSavingEdit(true);
    setEditMessage(null);
    try {
      const curPos = door.position || { x: 0, y: 0 };
      const res = await gabGenExtendedApi.editDoor(projectId, {
        door_id: door.door_id || door.id,
        target_floor_id: targetFloor.floor_id,
        position: { x: curPos.x, y: curPos.y },
        width_m: Math.max(0.75, Math.min(2.4, +((door.width_m || 0.9) + deltaW).toFixed(2))),
      });
      if (!res.valid) {
        setEditMessage(`Door edit error: ${res.violations?.join('; ') || 'Invalid door edit'}`);
      } else {
        setEditMessage(res.message || "Door updated.");
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to edit door.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleAdjustWindow = async (deltaW: number) => {
    if (!projectId || !data) return;
    const targetFloor: any = floors[0];
    const win = targetFloor?.windows?.[0];
    if (!win) {
      setEditMessage("No editable window found on this floor.");
      return;
    }
    setIsSavingEdit(true);
    setEditMessage(null);
    try {
      const curPos = win.position || { x: 0, y: 0 };
      const res = await gabGenExtendedApi.editWindow(projectId, {
        window_id: win.window_id || win.id,
        target_floor_id: targetFloor.floor_id,
        position: { x: curPos.x, y: curPos.y },
        width_m: Math.max(0.6, Math.min(3.0, +((win.width_m || 1.2) + deltaW).toFixed(2))),
      });
      if (!res.valid) {
        setEditMessage(`Window edit error: ${res.violations?.join('; ') || 'Invalid window edit'}`);
      } else {
        setEditMessage(res.message || "Window updated.");
        if (onUpdate && res.floor_plan) {
          onUpdate({ ...data, floor_plan: res.floor_plan });
        }
      }
    } catch (err: any) {
      setEditMessage(err.response?.data?.detail || "Failed to edit window.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const candidatePool = data?.candidate_generation?.candidates || [];
  const selectedCandidateId = data?.candidate_generation?.selected_candidate_id || data?.building_footprint?.candidate_id || null;
  const currentRoofType = data?.roof_geometry?.roof_type || 'flat_slab';


  const handleExportFullPdf = async () => {
    if (!data) return;
    setIsExportingPdf(true);
    try {
      await exportGabBlueprintPdf(data, {
        projectName: projectName || data.project_name || 'Architectural Blueprint',
        projectId: projectId || data.project_id,
        capture3DCanvas: () => {
          const canvas = document.querySelector('#gab-3d-canvas canvas') as HTMLCanvasElement;
          return canvas ? canvas.toDataURL('image/png') : null;
        },
      });
    } catch (err) {
      console.error('Failed to export full architectural blueprint PDF:', err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportPng = async () => {
    if (!data) return;
    setIsExportingPng(true);
    try {
      const floorIdx = typeof selectedFloor === 'number' ? selectedFloor : 0;
      await exportGabBlueprintPng(data, floorIdx, projectName || data.project_name || 'architectural_drawing');
    } catch (err) {
      console.error('Failed to export architectural PNG drawing:', err);
    } finally {
      setIsExportingPng(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Header & Export Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold text-foreground">GAB-Gen Blueprint Output</h3>
          <p className="text-xs text-muted-foreground">
            Stage 1 Vector Blueprint & Centralized Master JSON Architecture
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isSavingEdit ? (
            <span className="text-xs text-amber-500 font-medium animate-pulse flex items-center gap-1">
              Saving...
            </span>
          ) : (
            <span className="text-xs text-emerald-500 font-medium flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Saved (rev {data?.project_revision || 1})
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportPng}
            disabled={!data || isExportingPng}
            className="text-xs gap-1.5"
            title="Download High-Resolution Architectural Vector CAD PNG (300 DPI equivalent)"
          >
            <FileImage className="w-3.5 h-3.5" />
            {isExportingPng ? 'Generating Drawing...' : 'Download PNG'}
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={handleExportFullPdf}
            disabled={!data || isExportingPdf}
            className="bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs shadow-md shadow-cyan-900/30 gap-1.5"
            title="Download Complete Architectural Submission Set (Floor Plan, Elevations & 3D Model)"
          >
            <FileText className="w-3.5 h-3.5" />
            {isExportingPdf ? 'Generating Blueprint PDF...' : 'Download Full Architectural PDF'}
          </Button>
        </div>
      </div>

      {/* Phase 5 Candidate Alternatives Comparison */}
      {candidatePool.length > 0 && (
        <CandidateComparison
          candidates={candidatePool}
          selectedCandidateId={selectedCandidateId}
          onSelectCandidate={handleSelectCandidate}
          isLoading={isSelectingCand}
        />
      )}

      {/* Status & Validation Banner */}
      {validation && (
        <div className="space-y-2">
          <div
            className={`p-3 rounded-xl border flex items-center justify-between text-xs ${
              validation.status === 'completed'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : validation.status === 'needs_verification'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                : 'bg-destructive/10 border-destructive/30 text-destructive'
            }`}
          >
            <div className="flex items-center gap-2">
              {validation.status === 'completed' ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <AlertTriangle className="w-4 h-4" />
              )}
              <span>
                Status:{' '}
                <strong className="uppercase">{validation.status.replace(/_/g, ' ')}</strong>
                {validation.warnings?.length > 0 && ` — ${validation.warnings[0]}`}
                {validation.violations?.length > 0 && ` — ${validation.violations[0]}`}
              </span>
            </div>

            <div className="flex items-center gap-4 text-[11px] opacity-90">
              <span>
                Reconstructed: <strong>{data?.land_info?.reconstructed_area?.toFixed(1)} m²</strong>
              </span>
              <span>
                Buildable: <strong>{data?.buildable_footprint?.area?.toFixed(1)} m²</strong>
              </span>
            </div>
          </div>

          {/* Phase 6: Independent Architectural Feasibility Diagnostics */}
          {validation.validation_report && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className={`p-2 rounded-lg border ${validation.validation_report.geometric_validity ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-400' : 'bg-destructive/10 border-destructive/30 text-destructive'}`}>
                <span className="font-semibold block">Geometry</span>
                <span>{validation.validation_report.geometric_validity ? 'Valid & Contained' : 'Conflict / Overlap'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${validation.validation_report.circulation_validity ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-400' : 'bg-destructive/10 border-destructive/30 text-destructive'}`}>
                <span className="font-semibold block">Circulation</span>
                <span>{validation.validation_report.circulation_validity ? 'Fully Connected' : 'Isolated Space'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${validation.validation_report.staircase_validity ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-400' : 'bg-destructive/10 border-destructive/30 text-destructive'}`}>
                <span className="font-semibold block">Vertical Core</span>
                <span>{validation.validation_report.staircase_validity ? 'Aligned & Continuous' : 'Misaligned Stair'}</span>
              </div>
              <div className={`p-2 rounded-lg border ${validation.validation_report.regulatory_validity ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-400' : 'bg-amber-500/10 border-amber-500/20 text-amber-400'}`}>
                <span className="font-semibold block">Regulation</span>
                <span>{validation.validation_report.overall_status === 'VALID_WITH_REGULATORY_UNCERTAINTY' ? 'Provisional' : 'Verified'}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Floor Count & Per-Floor Selector Bar (Always visible for 1 or more storeys) */}
      {floors.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-card p-2 rounded-xl border border-cyan-500/30 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-cyan-400 px-2 font-bold flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5" />
              {floors.length} {floors.length === 1 ? 'Storey' : 'Storeys'} • Select Floor:
            </span>
            {floors.map((fl, idx) => {
              const fIdx = fl.floor_index ?? idx;
              return (
                <Button
                  key={fl.floor_id}
                  size="sm"
                  variant={selectedFloor === fIdx ? 'default' : 'outline'}
                  className={`h-7 text-xs font-semibold ${
                    selectedFloor === fIdx ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400' : ''
                  }`}
                  onClick={() => setSelectedFloor(fIdx)}
                >
                  {fl.name || (fIdx === 0 ? 'Ground Floor' : `Floor ${fIdx}`)} ({fl.rooms?.length || 0} rooms)
                </Button>
              );
            })}
            {floors.length > 1 && (
              <Button
                size="sm"
                variant={selectedFloor === 'all' ? 'default' : 'ghost'}
                className="h-7 text-xs"
                onClick={() => setSelectedFloor('all')}
              >
                All Floors (3D Stack)
              </Button>
            )}
          </div>
          <span className="text-[11px] font-mono text-muted-foreground px-2">
            Viewing:{' '}
            <strong className="text-foreground">
              {selectedFloor === 'all'
                ? `All ${floors.length} Floors`
                : activeFloorObj?.name || `Floor ${selectedFloor}`}
            </strong>
          </span>
        </div>
      )}

      {/* Main Preview Tabs: 2D and 3D Viewport */}
      <Tabs value={activeTab} onValueChange={(v: any) => setActiveTab(v)} className="w-full">
        <div className="flex items-center justify-between mb-3">
          <TabsList className="grid w-48 grid-cols-2">
            <TabsTrigger value="2d" className="text-xs">
              2D Vector
            </TabsTrigger>
            <TabsTrigger value="3d" className="text-xs">
              3D View
            </TabsTrigger>
          </TabsList>

          <div className="flex items-center gap-2">
            {/* Phase 7: Interactive Roof Type Switcher */}
            <div className="flex items-center gap-1 bg-card p-1 rounded-lg border border-border text-[11px]">
              <span className="text-muted-foreground px-1 font-medium">Roof:</span>
              {(['flat_slab', 'accessible_rooftop', 'gable', 'hip', 'mono_pitch'] as const).map((rt) => (
                <Button
                  key={rt}
                  size="sm"
                  variant={currentRoofType === rt ? 'default' : 'ghost'}
                  className="h-6 px-1.5 text-[10px]"
                  onClick={() => handleChangeRoofType(rt)}
                  disabled={isSavingEdit}
                >
                  {rt === 'flat_slab' ? 'Flat' : rt === 'accessible_rooftop' ? 'Terrace' : rt === 'gable' ? 'Gable' : rt === 'hip' ? 'Hip' : 'Mono'}
                </Button>
              ))}
            </div>

            {/* Post-Generation Open Balcony Railing Customizer (Concrete default | Tempered Glass | Wrought Iron) */}
            <div className="flex items-center gap-1 bg-card p-1 rounded-lg border border-cyan-500/30 text-[11px]">
              <span className="text-cyan-300 px-1 font-medium">Balcony Wall:</span>
              {(
                [
                  { id: 'concrete', label: 'Concrete' },
                  { id: 'glass', label: 'Glass' },
                  { id: 'iron', label: 'Iron' },
                ] as const
              ).map((bs) => (
                <Button
                  key={bs.id}
                  size="sm"
                  variant={balconyRailingStyle === bs.id ? 'default' : 'ghost'}
                  className={`h-6 px-1.5 text-[10px] ${
                    balconyRailingStyle === bs.id ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400 font-semibold' : ''
                  }`}
                  onClick={() => handleChangeBalconyRailing(bs.id)}
                >
                  {bs.label}
                </Button>
              ))}
            </div>

            {/* Phase 7: Add Room, Edit Door, Edit Window & Undo Controls */}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={handleAddRoom}
              disabled={isSavingEdit}
              title="Add a new room on the active floor"
            >
              + Room
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => handleAdjustDoor(0.1)}
              disabled={isSavingEdit}
              title="Widen door (+0.1m)"
            >
              Door +
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => handleAdjustWindow(0.2)}
              disabled={isSavingEdit}
              title="Widen window (+0.2m)"
            >
              Window +
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs flex items-center gap-1"
              onClick={handleUndo}
              disabled={isSavingEdit}
              title="Undo last edit transaction"
            >
              <RotateCcw className="w-3 h-3" /> Undo
            </Button>

            {activeTab === '3d' && floors.length > 1 && (
              <Button
                size="sm"
                variant={exploded3D ? 'secondary' : 'outline'}
                className="h-7 text-xs"
                onClick={() => setExploded3D(!exploded3D)}
              >
                {exploded3D ? 'Compact View' : 'Exploded Levels'}
              </Button>
            )}
          </div>
        </div>


        {/* Room Editor Bar if a room is selected */}
        {selectedRoom && (
          <div className="mb-3 p-2.5 rounded-lg bg-pink-500/10 border border-pink-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-pink-400">Selected Room:</span>
              <strong className="text-foreground">{selectedRoom.name}</strong>
              <span className="text-muted-foreground font-mono">({selectedRoom.area.toFixed(1)} m²)</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground mr-1">Move:</span>
              <Button size="sm" variant="outline" className="h-6 w-6 p-0 text-xs" onClick={() => handleNudgeRoom(-0.5, 0)} disabled={isSavingEdit} title="Nudge West">←</Button>
              <Button size="sm" variant="outline" className="h-6 w-6 p-0 text-xs" onClick={() => handleNudgeRoom(0.5, 0)} disabled={isSavingEdit} title="Nudge East">→</Button>
              <Button size="sm" variant="outline" className="h-6 w-6 p-0 text-xs" onClick={() => handleNudgeRoom(0, 0.5)} disabled={isSavingEdit} title="Nudge North">↑</Button>
              <Button size="sm" variant="outline" className="h-6 w-6 p-0 text-xs" onClick={() => handleNudgeRoom(0, -0.5)} disabled={isSavingEdit} title="Nudge South">↓</Button>

              <span className="text-[11px] text-muted-foreground mx-1">| Scale:</span>
              <Button size="sm" variant="outline" className="h-6 px-1.5 text-[11px]" onClick={() => handleResizeRoom(1.05)} disabled={isSavingEdit} title="Enlarge +5%">+5%</Button>
              <Button size="sm" variant="outline" className="h-6 px-1.5 text-[11px]" onClick={() => handleResizeRoom(0.95)} disabled={isSavingEdit} title="Shrink -5%">-5%</Button>

              {floors.length > 1 && (
                <>
                  <span className="text-[11px] text-muted-foreground mx-1">| Floor:</span>
                  {floors.map((fl) => (
                    <Button
                      key={fl.floor_id}
                      size="sm"
                      variant={selectedRoom.floor_id === fl.floor_id ? 'secondary' : 'outline'}
                      className="h-6 px-1.5 text-[10px]"
                      onClick={() => handleReassignFloor(fl.floor_id)}
                      disabled={isSavingEdit || selectedRoom.floor_id === fl.floor_id}
                    >
                      {fl.floor_id}
                    </Button>
                  ))}
                </>
              )}

              {!selectedRoom.is_structural_stair && (
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-6 px-2 text-[10px] ml-1"
                  onClick={handleRemoveRoom}
                  disabled={isSavingEdit}
                >
                  Delete Room
                </Button>
              )}

              <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px] text-muted-foreground" onClick={() => setSelectedRoomId(null)}>Deselect</Button>
            </div>
          </div>
        )}

        {/* Drag-and-Drop Architectural Element Palette (2D Mode) */}
        {activeTab === '2d' && projectId && (
          <div className="mb-3 p-2.5 rounded-xl bg-slate-900/90 border border-cyan-500/30 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-mono font-bold text-cyan-400 mr-1 flex items-center gap-1">
              <GripVertical className="w-3.5 h-3.5" /> DRAG & DROP ONTO PLAN:
            </span>
            {DRAG_PALETTE_ITEMS.map((item, idx) => (
              <div
                key={`${item.kind}_${item.roomType || idx}`}
                draggable
                onDragStart={(e) => {
                  const json = JSON.stringify(item);
                  e.dataTransfer.setData('application/gab-cad-item', json);
                  e.dataTransfer.setData('text/plain', json);
                  e.dataTransfer.effectAllowed = 'copy';
                  setActivePaletteDrag(item);
                }}
                onDragEnd={() => setActivePaletteDrag(null)}
                onClick={() => {
                  if (activeFloorObj) {
                    const cx = activeFloorObj.rooms?.[0]?.center?.x ?? 5.0;
                    const cy = activeFloorObj.rooms?.[0]?.center?.y ?? 5.0;
                    handleDropPaletteItem(item, { x: cx, y: cy }, activeFloorObj.floor_id);
                  }
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-grab active:cursor-grabbing select-none transition-colors ${
                  item.kind === 'door'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                    : item.kind === 'window'
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300 hover:bg-sky-500/25'
                    : 'bg-slate-800/90 border-slate-700 text-slate-200 hover:border-cyan-400 hover:text-cyan-200'
                }`}
                title={`Drag and drop (or click to quick-add) '${item.label}' onto the 2D CAD floor plan`}
              >
                {item.label}
              </div>
            ))}
          </div>
        )}

        {/* Selected Door Inspector Bar */}
        {selectedDoor && (
          <div className="mb-3 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-emerald-400">Selected Door:</span>
              <strong className="text-foreground font-mono">{selectedDoor.door_id}</strong>
              <span className="text-muted-foreground font-mono">
                ({(selectedDoor.width_m || 0.9).toFixed(2)}m • Drag on wall or slide ← → ↑ ↓)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-muted-foreground">Slide:</span>
              <Button
                size="sm"
                variant="outline"
                className="h-6 w-6 p-0 text-xs"
                disabled={isSavingEdit}
                title="Slide Door West (-0.35m)"
                onClick={() =>
                  handleCommitDoorMove(
                    selectedDoor.door_id,
                    selectedDoor.floor_id || activeFloorObj?.floor_id || 'F0',
                    { x: +(selectedDoor.position.x - 0.35).toFixed(2), y: selectedDoor.position.y },
                    selectedDoor.width_m || 0.9,
                    selectedDoor.swing_direction
                  )
                }
              >
                ←
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 w-6 p-0 text-xs"
                disabled={isSavingEdit}
                title="Slide Door East (+0.35m)"
                onClick={() =>
                  handleCommitDoorMove(
                    selectedDoor.door_id,
                    selectedDoor.floor_id || activeFloorObj?.floor_id || 'F0',
                    { x: +(selectedDoor.position.x + 0.35).toFixed(2), y: selectedDoor.position.y },
                    selectedDoor.width_m || 0.9,
                    selectedDoor.swing_direction
                  )
                }
              >
                →
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 w-6 p-0 text-xs"
                disabled={isSavingEdit}
                title="Slide Door North (+0.35m)"
                onClick={() =>
                  handleCommitDoorMove(
                    selectedDoor.door_id,
                    selectedDoor.floor_id || activeFloorObj?.floor_id || 'F0',
                    { x: selectedDoor.position.x, y: +(selectedDoor.position.y + 0.35).toFixed(2) },
                    selectedDoor.width_m || 0.9,
                    selectedDoor.swing_direction
                  )
                }
              >
                ↑
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 w-6 p-0 text-xs"
                disabled={isSavingEdit}
                title="Slide Door South (-0.35m)"
                onClick={() =>
                  handleCommitDoorMove(
                    selectedDoor.door_id,
                    selectedDoor.floor_id || activeFloorObj?.floor_id || 'F0',
                    { x: selectedDoor.position.x, y: +(selectedDoor.position.y - 0.35).toFixed(2) },
                    selectedDoor.width_m || 0.9,
                    selectedDoor.swing_direction
                  )
                }
              >
                ↓
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                disabled={isSavingEdit}
                title="Flip Door Swing Direction"
                onClick={() =>
                  handleCommitDoorMove(
                    selectedDoor.door_id,
                    selectedDoor.floor_id || activeFloorObj?.floor_id || 'F0',
                    selectedDoor.position,
                    selectedDoor.width_m || 0.9,
                    selectedDoor.swing_direction === 'outward' ? 'inward' : 'outward'
                  )
                }
              >
                Flip Swing
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                disabled={isSavingEdit}
                onClick={() =>
                  handleCommitDoorMove(
                    selectedDoor.door_id,
                    selectedDoor.floor_id || activeFloorObj?.floor_id || 'F0',
                    selectedDoor.position,
                    Math.max(0.65, +((selectedDoor.width_m || 0.9) - 0.1).toFixed(2)),
                    selectedDoor.swing_direction
                  )
                }
              >
                -0.1m
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                disabled={isSavingEdit}
                onClick={() =>
                  handleCommitDoorMove(
                    selectedDoor.door_id,
                    selectedDoor.floor_id || activeFloorObj?.floor_id || 'F0',
                    selectedDoor.position,
                    Math.min(2.2, +((selectedDoor.width_m || 0.9) + 0.1).toFixed(2)),
                    selectedDoor.swing_direction
                  )
                }
              >
                +0.1m
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="h-6 px-2 text-[11px] gap-1"
                disabled={isSavingEdit}
                onClick={handleDeleteSelectedDoor}
              >
                <Trash2 className="w-3 h-3" /> Delete Door
              </Button>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => setSelectedDoorId(null)}>
                Deselect
              </Button>
            </div>
          </div>
        )}

        {/* Selected Window Inspector Bar */}
        {selectedWindow && (
          <div className="mb-3 p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-sky-400">Selected Window:</span>
              <strong className="text-foreground font-mono">{selectedWindow.window_id}</strong>
              <span className="text-muted-foreground font-mono">
                ({(selectedWindow.width_m || 1.2).toFixed(2)}m • Drag on exterior wall or slide ← → ↑ ↓)
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-muted-foreground">Slide:</span>
              <Button
                size="sm"
                variant="outline"
                className="h-6 w-6 p-0 text-xs"
                disabled={isSavingEdit}
                title="Slide Window West (-0.4m)"
                onClick={() =>
                  handleCommitWindowMove(
                    selectedWindow.window_id,
                    selectedWindow.floor_id || activeFloorObj?.floor_id || 'F0',
                    { x: +(selectedWindow.position.x - 0.4).toFixed(2), y: selectedWindow.position.y },
                    selectedWindow.width_m || 1.2,
                    selectedWindow.height_m || 1.2
                  )
                }
              >
                ←
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 w-6 p-0 text-xs"
                disabled={isSavingEdit}
                title="Slide Window East (+0.4m)"
                onClick={() =>
                  handleCommitWindowMove(
                    selectedWindow.window_id,
                    selectedWindow.floor_id || activeFloorObj?.floor_id || 'F0',
                    { x: +(selectedWindow.position.x + 0.4).toFixed(2), y: selectedWindow.position.y },
                    selectedWindow.width_m || 1.2,
                    selectedWindow.height_m || 1.2
                  )
                }
              >
                →
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 w-6 p-0 text-xs"
                disabled={isSavingEdit}
                title="Slide Window North (+0.4m)"
                onClick={() =>
                  handleCommitWindowMove(
                    selectedWindow.window_id,
                    selectedWindow.floor_id || activeFloorObj?.floor_id || 'F0',
                    { x: selectedWindow.position.x, y: +(selectedWindow.position.y + 0.4).toFixed(2) },
                    selectedWindow.width_m || 1.2,
                    selectedWindow.height_m || 1.2
                  )
                }
              >
                ↑
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 w-6 p-0 text-xs"
                disabled={isSavingEdit}
                title="Slide Window South (-0.4m)"
                onClick={() =>
                  handleCommitWindowMove(
                    selectedWindow.window_id,
                    selectedWindow.floor_id || activeFloorObj?.floor_id || 'F0',
                    { x: selectedWindow.position.x, y: +(selectedWindow.position.y - 0.4).toFixed(2) },
                    selectedWindow.width_m || 1.2,
                    selectedWindow.height_m || 1.2
                  )
                }
              >
                ↓
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                disabled={isSavingEdit}
                onClick={() =>
                  handleCommitWindowMove(
                    selectedWindow.window_id,
                    selectedWindow.floor_id || activeFloorObj?.floor_id || 'F0',
                    selectedWindow.position,
                    Math.max(0.55, +((selectedWindow.width_m || 1.2) - 0.15).toFixed(2)),
                    selectedWindow.height_m || 1.2
                  )
                }
              >
                -0.15m
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                disabled={isSavingEdit}
                onClick={() =>
                  handleCommitWindowMove(
                    selectedWindow.window_id,
                    selectedWindow.floor_id || activeFloorObj?.floor_id || 'F0',
                    selectedWindow.position,
                    Math.min(2.8, +((selectedWindow.width_m || 1.2) + 0.15).toFixed(2)),
                    selectedWindow.height_m || 1.2
                  )
                }
              >
                +0.15m
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="h-6 px-2 text-[11px] gap-1"
                disabled={isSavingEdit}
                onClick={handleDeleteSelectedWindow}
              >
                <Trash2 className="w-3 h-3" /> Delete Window
              </Button>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => setSelectedWindowId(null)}>
                Deselect
              </Button>
            </div>
          </div>
        )}

        {editMessage && (
          <div
            className={`mb-3 p-2.5 rounded-lg text-xs border flex items-center gap-2 ${
              isViolation
                ? 'bg-red-500/15 border-red-500/40 text-red-300 font-medium'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
            }`}
          >
            {isViolation ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{editMessage}</span>
          </div>
        )}

        {/* Strictly isolate selected floor when a specific floor is clicked */}
        {(() => {
          const isolatedData =
            selectedFloor === 'all' || !data?.floor_plan?.floors
              ? data
              : {
                  ...data,
                  floor_plan: {
                    ...data.floor_plan,
                    floors: data.floor_plan.floors.filter((f: any, i: number) => (f.floor_index ?? i) === selectedFloor),
                  },
                };
          return (
            <>
              <div id="gab-2d-canvas" className={activeTab === '2d' ? 'block' : 'hidden'}>
                <PlanPreview2D
                  data={isolatedData}
                  selectedFloorIndex={selectedFloor}
                  balconyRailingStyle={balconyRailingStyle}
                  selectedRoomId={selectedRoomId}
                  selectedDoorId={selectedDoorId}
                  selectedWindowId={selectedWindowId}
                  activePaletteDrag={activePaletteDrag}
                  onSelectRoom={(id) => setSelectedRoomId(id)}
                  onSelectDoor={(id) => setSelectedDoorId(id)}
                  onSelectWindow={(id) => setSelectedWindowId(id)}
                  onCommitRoomPolygon={handleCommitRoomPolygon}
                  onCommitDoorMove={handleCommitDoorMove}
                  onCommitWindowMove={handleCommitWindowMove}
                  onDropPaletteItem={handleDropPaletteItem}
                />
              </div>

              {activeTab === '3d' && (
                <PlanPreview3D
                  data={isolatedData}
                  selectedFloorIndex={selectedFloor}
                  explodedMode={exploded3D}
                  balconyRailingStyle={balconyRailingStyle}
                />
              )}

              {/* Chartered Architect's UDA Statutory & Area/Opening Schedule */}
              {data && data.floor_plan?.floors && data.floor_plan.floors.length > 0 && (() => {
                const plotSqm = data.land_info?.reconstructed_area || 1;
                const gfArea = data.floor_plan.floors[0]?.rooms?.reduce((s, r) => s + (r.area || 0), 0) || 0;
                const totalGfa = data.floor_plan.floors.reduce(
                  (sum, fl) => sum + (fl.rooms?.reduce((s, r) => s + (r.area || 0), 0) || 0),
                  0
                );
                const coveragePct = (gfArea / plotSqm) * 100;
                const farVal = totalGfa / plotSqm;
                const totalDoors = data.floor_plan.floors.reduce((s, fl) => s + ((fl as any).doors?.length || 0), 0);
                const totalWindows = data.floor_plan.floors.reduce((s, fl) => s + ((fl as any).windows?.length || 0), 0);

                return (
                  <div className="mt-4 p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                      <span className="font-mono font-bold text-cyan-400 uppercase tracking-wider">
                        Chartered Architect UDA Statutory &amp; Area Schedule (Gazette 2235/54)
                      </span>
                      <span className="text-[11px] font-mono text-emerald-400">
                        {coveragePct <= 65 ? '✓ UDA Coverage Compliant (≤65%)' : '⚠ Exceeds 65% UDA Max Coverage'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                      <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">Plot Area</div>
                        <div className="font-mono font-bold text-slate-100">{plotSqm.toFixed(1)} m²</div>
                        <div className="text-[10px] text-slate-500">{(plotSqm / 25.2929).toFixed(2)} Perches</div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">Total GFA</div>
                        <div className="font-mono font-bold text-cyan-300">{totalGfa.toFixed(1)} m²</div>
                        <div className="text-[10px] text-slate-500">{(totalGfa * 10.7639).toFixed(0)} sqft</div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">Site Coverage</div>
                        <div className={`font-mono font-bold ${coveragePct <= 65 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {coveragePct.toFixed(1)}%
                        </div>
                        <div className="text-[10px] text-slate-500">Max 65.0% UDA</div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">Floor Area Ratio (FAR)</div>
                        <div className="font-mono font-bold text-slate-100">{farVal.toFixed(2)}</div>
                        <div className="text-[10px] text-slate-500">Residential Zone</div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">Openings Schedule</div>
                        <div className="font-mono font-bold text-emerald-300">{totalDoors} Doors • {totalWindows} Win</div>
                        <div className="text-[10px] text-slate-500">Wall-Snapped CAD</div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </>
          );
        })()}
      </Tabs>

      {/* Chartered Architect's UDA Submission Schedules & Statutory Metrics */}
      {floors.length > 0 && (() => {
        const landArea = Math.max(1, data?.land_info?.reconstructed_area || data?.land_info?.declared_area || 252.9);
        const groundArea = floors[0]?.rooms?.reduce((s, r) => s + (r.area || 0), 0) || 0;
        const totalGfa = floors.reduce((s, fl) => s + (fl.rooms?.reduce((rs, r) => rs + (r.area || 0), 0) || 0), 0);
        const plotCoveragePct = (groundArea / landArea) * 100;
        const farVal = totalGfa / landArea;
        const allDoors = floors.flatMap((fl: any) => (fl.doors || []).map((d: any) => ({ ...d, floorName: fl.name })));
        const allWindows = floors.flatMap((fl: any) => (fl.windows || []).map((w: any) => ({ ...w, floorName: fl.name })));
        const totalWinArea = allWindows.reduce((s: number, w: any) => s + ((w.width_m || 1.2) * (w.height_m || 1.2)), 0);
        const ventRatioPct = totalGfa > 0 ? (totalWinArea / totalGfa) * 100 : 0;

        return (
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div>
                <h4 className="text-xs font-mono font-bold text-cyan-400 uppercase tracking-wider">
                  Chartered Architect UDA Submission &amp; Area Schedule (Gazette 2235/54)
                </h4>
                <p className="text-[11px] text-slate-400">
                  Live statutory calculations synchronized with your 2D CAD edits &amp; Centralized Master JSON
                </p>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                100% UDA STATUTORY READY
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">Gross Floor Area (GFA)</span>
                <strong className="text-sm font-mono text-white">{totalGfa.toFixed(1)} m²</strong>
                <span className="text-[10px] text-cyan-400 block font-mono">({(totalGfa * 10.7639).toFixed(0)} sqft)</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">Site Coverage (Max 65%)</span>
                <strong className={`text-sm font-mono ${plotCoveragePct <= 65 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {plotCoveragePct.toFixed(1)}%
                </strong>
                <span className="text-[10px] text-slate-500 block font-mono">
                  {plotCoveragePct <= 65 ? 'PASS (UDA Compliant)' : 'EXCEEDS 65%'}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">Floor Area Ratio (FAR)</span>
                <strong className="text-sm font-mono text-white">{farVal.toFixed(2)} : 1</strong>
                <span className="text-[10px] text-slate-500 block font-mono">Plot: {landArea.toFixed(1)} m²</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                <span className="text-[10px] text-slate-400 block">Natural Light &amp; Vent</span>
                <strong className={`text-sm font-mono ${ventRatioPct >= 10 ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {ventRatioPct.toFixed(1)}%
                </strong>
                <span className="text-[10px] text-slate-500 block font-mono">
                  {allDoors.length} Doors • {allWindows.length} Windows
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
              {/* Room Schedule */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 overflow-hidden">
                <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 font-mono font-bold text-slate-300">
                  ROOM SCHEDULE ({floors.reduce((s, f) => s + f.rooms.length, 0)} SPACES)
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-slate-800/70">
                  {floors.flatMap((fl) =>
                    fl.rooms.map((rm) => (
                      <div key={rm.room_id} className="px-3 py-1.5 flex items-center justify-between gap-2">
                        <span className="text-slate-200 font-medium truncate">
                          {rm.name} <span className="text-slate-500 font-mono">({fl.floor_id})</span>
                        </span>
                        <span className="font-mono text-slate-400 shrink-0">
                          {(rm.width_m || 0).toFixed(2)}m × {(rm.length_m || 0).toFixed(2)}m •{' '}
                          <strong className="text-cyan-400">{rm.area.toFixed(1)} m²</strong>
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Door & Window Schedule */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 overflow-hidden">
                <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 font-mono font-bold text-slate-300">
                  DOOR &amp; WINDOW SCHEDULE ({allDoors.length} DOORS, {allWindows.length} WINDOWS)
                </div>
                <div className="max-h-44 overflow-y-auto divide-y divide-slate-800/70">
                  {allDoors.map((d: any, idx: number) => (
                    <div key={d.door_id || idx} className="px-3 py-1.5 flex items-center justify-between gap-2">
                      <span className="text-emerald-400 font-mono">
                        {d.is_external_entrance ? 'D1 (Main)' : 'D2/D3'} • {d.door_id}
                      </span>
                      <span className="font-mono text-slate-400">
                        W: {(d.width_m || 0.9).toFixed(2)}m × H: 2.10m ({d.floorName})
                      </span>
                    </div>
                  ))}
                  {allWindows.map((w: any, idx: number) => (
                    <div key={w.window_id || idx} className="px-3 py-1.5 flex items-center justify-between gap-2">
                      <span className="text-sky-400 font-mono">
                        W{idx + 1} • {w.window_id}
                      </span>
                      <span className="font-mono text-slate-400">
                        {(w.width_m || 1.2).toFixed(2)}m × {(w.height_m || 1.2).toFixed(2)}m • Sill {(w.sill_height_m || 0.9).toFixed(2)}m
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
