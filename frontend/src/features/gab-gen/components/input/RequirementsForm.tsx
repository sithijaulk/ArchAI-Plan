"use client";

import React, { useMemo } from 'react';
import { Plus, Trash2, Home, Layers, Sparkles, Building2, MapPin, AlertTriangle, CheckCircle, Info, Calculator } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ClientRequirements, RoomRequirement, RegulatoryContext } from '../../types';
import { SRI_LANKA_ADMIN_DATA } from '../../data/sriLankaLocations';

// Colombo District & Western Province Authority Coordinates + UDA Declared Status
const AUTHORITY_GEO_CATALOG: Array<{
  province: string;
  district: string;
  name: string;
  type: string;
  lat: number;
  lng: number;
  udaDeclared: boolean;
  maxCoveragePct: number;
}> = [
  { province: 'Western', district: 'Colombo', name: 'Colombo Municipal Council', type: 'Municipal Council', lat: 6.9271, lng: 79.8612, udaDeclared: true, maxCoveragePct: 65 },
  { province: 'Western', district: 'Colombo', name: 'Dehiwala-Mount Lavinia Municipal Council', type: 'Municipal Council', lat: 6.8402, lng: 79.8712, udaDeclared: true, maxCoveragePct: 65 },
  { province: 'Western', district: 'Colombo', name: 'Sri Jayawardenepura Kotte Municipal Council', type: 'Municipal Council', lat: 6.8941, lng: 79.9025, udaDeclared: true, maxCoveragePct: 65 },
  { province: 'Western', district: 'Colombo', name: 'Moratuwa Municipal Council', type: 'Municipal Council', lat: 6.7730, lng: 79.8816, udaDeclared: true, maxCoveragePct: 65 },
  { province: 'Western', district: 'Colombo', name: 'Kaduwela Municipal Council', type: 'Municipal Council', lat: 6.9357, lng: 79.9843, udaDeclared: true, maxCoveragePct: 65 },
  { province: 'Western', district: 'Colombo', name: 'Maharagama Urban Council', type: 'Urban Council', lat: 6.8480, lng: 79.9265, udaDeclared: true, maxCoveragePct: 62 },
  { province: 'Western', district: 'Colombo', name: 'Kesbewa Urban Council', type: 'Urban Council', lat: 6.7953, lng: 79.9388, udaDeclared: true, maxCoveragePct: 62 },
  { province: 'Western', district: 'Colombo', name: 'Boralesgamuwa Urban Council', type: 'Urban Council', lat: 6.8415, lng: 79.9016, udaDeclared: true, maxCoveragePct: 62 },
  { province: 'Western', district: 'Colombo', name: 'Kolonnawa Urban Council', type: 'Urban Council', lat: 6.9325, lng: 79.8920, udaDeclared: true, maxCoveragePct: 62 },
  { province: 'Western', district: 'Colombo', name: 'Homagama Pradeshiya Sabha', type: 'Pradeshiya Sabha', lat: 6.8440, lng: 80.0024, udaDeclared: false, maxCoveragePct: 58 },
  { province: 'Western', district: 'Colombo', name: 'Kotikawatta-Mulleriyawa Pradeshiya Sabha', type: 'Pradeshiya Sabha', lat: 6.9320, lng: 79.9340, udaDeclared: true, maxCoveragePct: 60 },
  { province: 'Western', district: 'Colombo', name: 'Seethawaka Pradeshiya Sabha', type: 'Pradeshiya Sabha', lat: 6.9522, lng: 80.2145, udaDeclared: false, maxCoveragePct: 58 },
];

interface RequirementsFormProps {
  requirements: ClientRequirements;
  onChange: (req: ClientRequirements) => void;
  onSave: () => Promise<void>;
  isSaving: boolean;
}

// Strictly architectural room options - Pantry removed (interior cupboard belongs to Component 3 ESAI)
const COMMON_ROOM_OPTIONS = [
  { type: 'verandah', label: 'Front Verandah (Isthoppuwa)', defaultArea: 7 },
  { type: 'living_room', label: 'Living Room', defaultArea: 22 },
  { type: 'dining_area', label: 'Dining Area', defaultArea: 14 },
  { type: 'kitchen', label: 'Kitchen', defaultArea: 12 },
  { type: 'master_bedroom', label: 'Master Bedroom', defaultArea: 16 },
  { type: 'bedroom', label: 'Bedroom', defaultArea: 12 },
  { type: 'attached_bathroom', label: 'Attached Bathroom (Ensuite)', defaultArea: 4.5 },
  { type: 'common_bathroom', label: 'Common Bathroom (Compact)', defaultArea: 3.0 },
  { type: 'study_office', label: 'Study / Home Office', defaultArea: 10 },
  { type: 'utility_room', label: 'Utility Room', defaultArea: 6 },
  { type: 'store_room', label: 'Store Room', defaultArea: 4 },
  { type: 'laundry', label: 'Laundry', defaultArea: 4 },
  { type: 'garage_parking', label: 'Attached Car Porch / Garage', defaultArea: 18 },
  { type: 'balcony', label: 'Balcony', defaultArea: 6 },
  { type: 'other', label: 'Custom / Other Space', defaultArea: 10 },
];

export const RequirementsForm: React.FC<RequirementsFormProps> = ({
  requirements,
  onChange,
  onSave,
  isSaving,
}) => {
  const updateField = (field: keyof ClientRequirements, value: any) => {
    onChange({ ...requirements, [field]: value });
  };

  const updateRegulatory = (field: keyof RegulatoryContext, value: any) => {
    const reg = requirements.regulatory_context || { jurisdiction_id: 'sri_lanka_uda_standard' };
    onChange({
      ...requirements,
      regulatory_context: { ...reg, [field]: value }
    });
  };

  const updateRegulatoryBatch = (updates: Partial<RegulatoryContext>) => {
    const reg = requirements.regulatory_context || { jurisdiction_id: 'sri_lanka_uda_standard' };
    onChange({
      ...requirements,
      regulatory_context: { ...reg, ...updates }
    });
  };

  // Synchronize derived bedroom and bathroom counts whenever rooms change
  const syncRoomCounts = (newRooms: RoomRequirement[]) => {
    const masterCount = newRooms
      .filter((r) => r.type === 'master_bedroom')
      .reduce((sum, r) => sum + (r.quantity || 1), 0);
    const regularBedCount = newRooms
      .filter((r) => r.type === 'bedroom')
      .reduce((sum, r) => sum + (r.quantity || 1), 0);
    const totalBedrooms = masterCount + regularBedCount;

    const attachedCount = newRooms
      .filter((r) => r.type === 'attached_bathroom')
      .reduce((sum, r) => sum + (r.quantity || 1), 0);
    const commonCount = newRooms
      .filter((r) => r.type === 'common_bathroom' || r.type === 'bathroom')
      .reduce((sum, r) => sum + (r.quantity || 1), 0);
    const totalBathrooms = attachedCount + commonCount;

    return {
      rooms: newRooms,
      bedroom_count: totalBedrooms,
      master_bedroom_count: masterCount,
      bathroom_count: totalBathrooms,
      attached_bathroom_count: attachedCount,
    };
  };

  const addRoom = (type: string = 'bedroom') => {
    const option = COMMON_ROOM_OPTIONS.find((o) => o.type === type);
    const newRoom: RoomRequirement = {
      id: `rm_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      type: type,
      quantity: 1,
      required: true,
      preferred_min_area: option ? option.defaultArea : 12,
      floor_preference: 'auto',
      priority: 'high',
      custom_name: option ? option.label : 'Custom Room'
    };

    // If adding an attached bathroom, link to first available bedroom if one exists
    if (type === 'attached_bathroom') {
      const bedrooms = requirements.rooms.filter((r) => r.type === 'master_bedroom' || r.type === 'bedroom');
      if (bedrooms.length > 0) {
        newRoom.attached_to_room_id = bedrooms[0].id;
        newRoom.custom_name = `Ensuite Bath (${bedrooms[0].custom_name || bedrooms[0].type})`;
      }
    }

    const updated = syncRoomCounts([...requirements.rooms, newRoom]);
    onChange({
      ...requirements,
      ...updated,
    });
  };

  const removeRoom = (id: string) => {
    const newRooms = requirements.rooms
      .filter((r) => r.id !== id)
      // If a bedroom is removed, detach any attached bathrooms pointing to it
      .map((r) => (r.attached_to_room_id === id ? { ...r, attached_to_room_id: undefined } : r));
    
    // Also remove any adjacencies referencing this room
    const newAdjacencies = (requirements.adjacencies || []).filter(
      (a) => a.source_room_id !== id && a.target_room_id !== id
    );

    const updated = syncRoomCounts(newRooms);
    onChange({
      ...requirements,
      ...updated,
      adjacencies: newAdjacencies,
    });
  };

  const updateRoom = (id: string, updates: Partial<RoomRequirement>) => {
    const newRooms = requirements.rooms.map((r) => (r.id === id ? { ...r, ...updates } : r));
    const updated = syncRoomCounts(newRooms);
    onChange({
      ...requirements,
      ...updated,
    });
  };

  const populateStandardProgramme = () => {
    const masterId = `rm_master_${Date.now()}`;
    const standardRooms: RoomRequirement[] = [
      {
        id: `rm_verandah_${Date.now()}`,
        type: 'verandah',
        custom_name: 'Front Verandah (Isthoppuwa)',
        quantity: 1,
        required: true,
        preferred_min_area: 7,
        floor_preference: '0',
        priority: 'high',
      },
      {
        id: `rm_living_${Date.now()}`,
        type: 'living_room',
        custom_name: 'Living Room',
        quantity: 1,
        required: true,
        preferred_min_area: 22,
        floor_preference: '0',
        priority: 'high',
      },
      {
        id: `rm_dining_${Date.now()}`,
        type: 'dining_area',
        custom_name: 'Dining Area',
        quantity: 1,
        required: true,
        preferred_min_area: 14,
        floor_preference: '0',
        priority: 'high',
      },
      {
        id: `rm_kitchen_${Date.now()}`,
        type: 'kitchen',
        custom_name: 'Kitchen',
        quantity: 1,
        required: true,
        preferred_min_area: 12,
        floor_preference: '0',
        priority: 'high',
      },
      {
        id: `rm_common_bath_${Date.now()}`,
        type: 'common_bathroom',
        custom_name: 'Common Bathroom',
        quantity: 1,
        required: true,
        preferred_min_area: 3.5,
        floor_preference: '0',
        priority: 'high',
      },
      {
        id: masterId,
        type: 'master_bedroom',
        custom_name: 'Master Bedroom',
        quantity: 1,
        required: true,
        preferred_min_area: 16,
        floor_preference: requirements.storey_count > 1 ? '1' : '0',
        priority: 'high',
      },
      {
        id: `rm_att_bath_${Date.now()}`,
        type: 'attached_bathroom',
        custom_name: 'Ensuite Attached Bath',
        quantity: 1,
        required: true,
        preferred_min_area: 4.5,
        floor_preference: requirements.storey_count > 1 ? '1' : '0',
        attached_to_room_id: masterId,
        priority: 'high',
      },
      {
        id: `rm_bed2_${Date.now()}`,
        type: 'bedroom',
        custom_name: 'Bedroom 2',
        quantity: 1,
        required: true,
        preferred_min_area: 12,
        floor_preference: requirements.storey_count > 1 ? '1' : '0',
        priority: 'medium',
      },
    ];

    if (requirements.storey_count > 1) {
      standardRooms.push({
        id: `rm_balcony_${Date.now()}`,
        type: 'balcony',
        custom_name: 'Balcony',
        quantity: 1,
        required: false,
        preferred_min_area: 6,
        floor_preference: '1',
        priority: 'low',
      });
    }

    const updated = syncRoomCounts(standardRooms);
    onChange({
      ...requirements,
      ...updated,
    });
  };

  // Statutory UDA Area Calculation based on Land Extent and Storeys
  const statutoryAreaRecommendation = useMemo(() => {
    const extent = requirements.declared_land_extent || 10;
    const unit = requirements.declared_land_unit || 'perches';
    const storeys = requirements.storey_count || 1;

    let areaSqm = extent;
    if (unit === 'perches') areaSqm = extent * 25.29285;
    else if (unit === 'acres') areaSqm = extent * 4046.856;
    else if (unit === 'sqft') areaSqm = extent * 0.092903;

    // Sri Lanka UDA Gazette No. 2235/54 Standard: Max 65% Ground Coverage
    const maxGroundCoverageSqm = areaSqm * 0.65;
    // Permissible FAR (Floor Area Ratio) typically 1.5 - 2.0 for low/mid residential
    const maxPermissibleGfa = Math.round(maxGroundCoverageSqm * Math.min(storeys, 2.5));
    return {
      landAreaSqm: Math.round(areaSqm * 10) / 10,
      maxGroundCoverageSqm: Math.round(maxGroundCoverageSqm * 10) / 10,
      recommendedGfa: maxPermissibleGfa
    };
  }, [requirements.declared_land_extent, requirements.declared_land_unit, requirements.storey_count]);

  const storeyOptions = [1, 2, 3, 4];
  const floorLabels = ["Ground Floor", "1st Floor", "2nd Floor", "3rd Floor"];

  const bedroomSummary = useMemo(() => {
    const master = requirements.rooms.filter((r) => r.type === 'master_bedroom').reduce((s, r) => s + (r.quantity || 1), 0);
    const standard = requirements.rooms.filter((r) => r.type === 'bedroom').reduce((s, r) => s + (r.quantity || 1), 0);
    return { master, standard, total: master + standard };
  }, [requirements.rooms]);

  const bathroomSummary = useMemo(() => {
    const attached = requirements.rooms.filter((r) => r.type === 'attached_bathroom').reduce((s, r) => s + (r.quantity || 1), 0);
    const common = requirements.rooms.filter((r) => r.type === 'common_bathroom' || r.type === 'bathroom').reduce((s, r) => s + (r.quantity || 1), 0);
    return { attached, common, total: attached + common };
  }, [requirements.rooms]);

  const [showAdvancedRooms, setShowAdvancedRooms] = React.useState(false);
  const [showAdvancedOrientation, setShowAdvancedOrientation] = React.useState(false);

  const adjustQuickRoomCount = (roomType: string, delta: number, defaultName: string, defaultArea: number, defaultFloor: string) => {
    let nextRooms: RoomRequirement[];

    // Create individual entries (qty=1) for Master Bed, Bedroom, Common Bath, and Attached Bath so each has its own Floor!
    if (roomType === 'master_bedroom' || roomType === 'bedroom' || roomType === 'common_bathroom') {
      const existingList = requirements.rooms.filter((r) => r.type === roomType);
      if (delta > 0) {
        const totalCurrent = existingList.reduce((s, r) => s + (r.quantity || 1), 0);
        if (totalCurrent >= 8) return;
        const nextIdx = totalCurrent + 1;
        const labelBase =
          roomType === 'master_bedroom'
            ? 'Master Bedroom'
            : roomType === 'common_bathroom'
            ? 'Common Bathroom'
            : 'Bedroom';
        nextRooms = [
          ...requirements.rooms,
          {
            id: `rm_${roomType}_${Date.now()}_${nextIdx}`,
            type: roomType,
            quantity: 1,
            required: true,
            preferred_min_area: defaultArea,
            floor_preference: (requirements.storey_count || 1) > 1 ? defaultFloor : '0',
            priority: 'high',
            custom_name: `${labelBase} ${nextIdx}`,
          },
        ];
      } else if (delta < 0 && existingList.length > 0) {
        const last = existingList[existingList.length - 1];
        if ((last.quantity || 1) > 1) {
          nextRooms = requirements.rooms.map((r) =>
            r.id === last.id ? { ...r, quantity: (r.quantity || 1) - 1 } : r
          );
        } else {
          nextRooms = requirements.rooms.filter((r) => r.id !== last.id && r.attached_to_room_id !== last.id);
        }
      } else {
        return;
      }
      const synced = syncRoomCounts(nextRooms);
      onChange({ ...requirements, ...synced });
      return;
    }

    // Attached bathrooms must be individual entries (qty=1 each) so EACH one can link to its own Bedroom!
    if (roomType === 'attached_bathroom') {
      const existingBaths = requirements.rooms.filter((r) => r.type === 'attached_bathroom');
      const allBeds = requirements.rooms.filter((r) => r.type === 'master_bedroom' || r.type === 'bedroom');
      if (delta > 0) {
        const usedBedIds = new Set(existingBaths.map((b) => b.attached_to_room_id).filter(Boolean));
        const nextBed = allBeds.find((b) => !usedBedIds.has(b.id)) || allBeds[0];
        const nextIdx = existingBaths.length + 1;
        nextRooms = [
          ...requirements.rooms,
          {
            id: `rm_att_${Date.now()}_${nextIdx}`,
            type: 'attached_bathroom',
            quantity: 1,
            required: true,
            preferred_min_area: defaultArea,
            floor_preference: nextBed ? nextBed.floor_preference : (requirements.storey_count || 1) > 1 ? defaultFloor : '0',
            priority: 'high',
            custom_name: `Attached Bathroom ${nextIdx}`,
            ...(nextBed ? { attached_to_room_id: nextBed.id } : {}),
          },
        ];
      } else if (delta < 0 && existingBaths.length > 0) {
        const lastBath = existingBaths[existingBaths.length - 1];
        if ((lastBath.quantity || 1) > 1) {
          nextRooms = requirements.rooms.map((r) =>
            r.id === lastBath.id ? { ...r, quantity: (r.quantity || 1) - 1 } : r
          );
        } else {
          nextRooms = requirements.rooms.filter((r) => r.id !== lastBath.id);
        }
      } else {
        return;
      }
      const synced = syncRoomCounts(nextRooms);
      onChange({ ...requirements, ...synced });
      return;
    }

    const existing = requirements.rooms.find((r) => r.type === roomType);
    if (existing) {
      const nextQty = (existing.quantity || 1) + delta;
      if (nextQty <= 0) {
        nextRooms = requirements.rooms.filter((r) => r.id !== existing.id);
      } else {
        nextRooms = requirements.rooms.map((r) =>
          r.id === existing.id ? { ...r, quantity: Math.min(6, nextQty) } : r
        );
      }
    } else if (delta > 0) {
      nextRooms = [
        ...requirements.rooms,
        {
          id: `rm_${roomType}_${Date.now()}`,
          type: roomType,
          quantity: 1,
          required: true,
          preferred_min_area: defaultArea,
          floor_preference: (requirements.storey_count || 1) > 1 ? defaultFloor : '0',
          priority: 'high',
          custom_name: defaultName,
        },
      ];
    } else {
      return;
    }
    const synced = syncRoomCounts(nextRooms);
    onChange({ ...requirements, ...synced });
  };

  return (
    <div className="space-y-6">
      {/* 1. Project & Regulatory Context */}
      <div className="space-y-3 p-4 rounded-xl bg-card border border-border">
        <div className="flex items-center gap-2 pb-2 border-b border-border/50">
          <MapPin className="w-4 h-4 text-primary" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">
            Project & Regulatory Jurisdiction
          </h4>
        </div>

        <div className="grid grid-cols-1 gap-3 text-xs">
          <div>
            <Label className="text-[11px] font-medium mb-1 block">Regulatory Authority / By-Laws</Label>
            <select
              value={requirements.regulatory_context?.jurisdiction_id || 'sri_lanka_uda_standard'}
              onChange={(e) => updateRegulatory('jurisdiction_id', e.target.value)}
              className="w-full px-2.5 py-2 text-xs bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="sri_lanka_uda_standard">Urban Development Authority (UDA) Sri Lanka - Gazette 2235/54 (Verified)</option>
              <option value="colombo_municipal_council">Colombo Municipal Council (CMC) Building By-laws (Verified)</option>
              <option value="research_test_relaxed">ArchAI Research Benchmark (Relaxed Test Rules)</option>
            </select>
          </div>
        </div>

        {/* Location & Local Authority (Dependent Selections) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs pt-1">
          <div>
            <Label className="text-[10px] text-muted-foreground block mb-1">Province</Label>
            <select
              value={requirements.regulatory_context?.province || ''}
              onChange={(e) => {
                const newProv = e.target.value;
                updateRegulatoryBatch({
                  province: newProv,
                  district: '',
                  local_authority_name: '',
                  local_authority_type: ''
                });
              }}
              className="w-full px-2 py-1.5 text-xs bg-background border border-border rounded text-foreground cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="">Select Province</option>
              <option value="Western">Western (47 Verified Councils)</option>
              <option value="Central">Central (Provisional)</option>
              <option value="Southern">Southern (Provisional)</option>
            </select>
          </div>

          <div>
            <Label className="text-[10px] text-muted-foreground block mb-1">District</Label>
            <select
              value={requirements.regulatory_context?.district || ''}
              onChange={(e) => {
                const newDist = e.target.value;
                updateRegulatoryBatch({
                  district: newDist,
                  local_authority_name: '',
                  local_authority_type: ''
                });
              }}
              disabled={!requirements.regulatory_context?.province}
              className="w-full px-2 py-1.5 text-xs bg-background border border-border rounded text-foreground cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="">Select District</option>
              {requirements.regulatory_context?.province && SRI_LANKA_ADMIN_DATA[requirements.regulatory_context.province] &&
                Object.keys(SRI_LANKA_ADMIN_DATA[requirements.regulatory_context.province].districts).map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))
              }
            </select>
          </div>

          <div>
            <Label className="text-[10px] text-muted-foreground block mb-1">Local Authority</Label>
            <select
              value={requirements.regulatory_context?.local_authority_name || ''}
              onChange={(e) => {
                const selectedName = e.target.value;
                const prov = requirements.regulatory_context?.province || 'Western';
                const dist = requirements.regulatory_context?.district || '';
                const authObj = SRI_LANKA_ADMIN_DATA[prov]?.districts[dist]?.authorities.find((a) => a.name === selectedName);
                updateRegulatoryBatch({
                  local_authority_name: selectedName,
                  local_authority_type: authObj?.type || ''
                });
              }}
              disabled={!requirements.regulatory_context?.district}
              className="w-full px-2 py-1.5 text-xs bg-background border border-border rounded text-foreground cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="">Select Authority</option>
              {requirements.regulatory_context?.province && requirements.regulatory_context?.district &&
                SRI_LANKA_ADMIN_DATA[requirements.regulatory_context.province]?.districts[requirements.regulatory_context.district]?.authorities.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.name} ({a.type})
                  </option>
                ))
              }
            </select>
          </div>
        </div>

        {/* Access Road Width & Google Map Pin (2-Way Jurisdiction & UDA/Non-UDA Auto-Filter) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2 border-t border-border/40">
          <div className="space-y-2">
            <div>
              <Label className="text-[10px] text-muted-foreground block mb-1">Access Road Width (meters)</Label>
              <Input
                type="number"
                step="0.5"
                min="1.5"
                max="30"
                value={requirements.regulatory_context?.road_width ?? 4.5}
                onChange={(e) => updateRegulatory('road_width', parseFloat(e.target.value) || 4.5)}
                placeholder="e.g. 4.5"
                className="text-xs h-8"
              />
            </div>

            {/* Live UDA Declared vs Non-UDA Local Authority Status Card */}
            {(() => {
              const curName = requirements.regulatory_context?.local_authority_name || 'Colombo Municipal Council';
              const geoMatch = AUTHORITY_GEO_CATALOG.find((g) => g.name.toLowerCase() === curName.toLowerCase());
              const isUda = requirements.regulatory_context?.uda_declared_area ?? (geoMatch ? geoMatch.udaDeclared : true);
              const maxCov = geoMatch?.maxCoveragePct ?? ((requirements.regulatory_context?.local_authority_type || '').toLowerCase().includes('pradeshiya') ? 58 : 65);
              return (
                <div className={`p-2.5 rounded-lg border text-[11px] space-y-1 ${isUda ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-200' : 'bg-amber-500/10 border-amber-500/30 text-amber-200'}`}>
                  <div className="font-bold flex items-center justify-between">
                    <span>{isUda ? '✓ UDA Declared Area' : '• Non-UDA Area (Local Authority Only)'}</span>
                    <span className="font-mono text-[10px]">Max Coverage: {maxCov}%</span>
                  </div>
                  <p className="text-[10px] opacity-85">
                    {isUda
                      ? `Applies UDA Gazette 2235/54 + ${curName} By-Laws.`
                      : `UDA Gazette does NOT apply here — filtered strictly by ${curName} By-Laws only.`}
                  </p>
                </div>
              );
            })()}

            {/* Quick Pin Nearest Colombo/Western Authority */}
            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <Label className="text-[10px] text-muted-foreground">Pin Lat</Label>
                <Input
                  type="number"
                  step="0.001"
                  value={requirements.regulatory_context?.latitude ?? 6.9271}
                  onChange={(e) => {
                    const lat = parseFloat(e.target.value) || 6.9271;
                    const lng = requirements.regulatory_context?.longitude ?? 79.8612;
                    const nearest = AUTHORITY_GEO_CATALOG.reduce((best, cur) =>
                      Math.hypot(cur.lat - lat, cur.lng - lng) < Math.hypot(best.lat - lat, best.lng - lng) ? cur : best
                    );
                    updateRegulatoryBatch({
                      latitude: lat,
                      province: nearest.province,
                      district: nearest.district,
                      local_authority_name: nearest.name,
                      local_authority_type: nearest.type,
                      uda_declared_area: nearest.udaDeclared,
                    });
                  }}
                  className="h-7 text-[11px] font-mono"
                />
              </div>
              <div>
                <Label className="text-[10px] text-muted-foreground">Pin Lng</Label>
                <Input
                  type="number"
                  step="0.001"
                  value={requirements.regulatory_context?.longitude ?? 79.8612}
                  onChange={(e) => {
                    const lng = parseFloat(e.target.value) || 79.8612;
                    const lat = requirements.regulatory_context?.latitude ?? 6.9271;
                    const nearest = AUTHORITY_GEO_CATALOG.reduce((best, cur) =>
                      Math.hypot(cur.lat - lat, cur.lng - lng) < Math.hypot(best.lat - lat, best.lng - lng) ? cur : best
                    );
                    updateRegulatoryBatch({
                      longitude: lng,
                      province: nearest.province,
                      district: nearest.district,
                      local_authority_name: nearest.name,
                      local_authority_type: nearest.type,
                      uda_declared_area: nearest.udaDeclared,
                    });
                  }}
                  className="h-7 text-[11px] font-mono"
                />
              </div>
            </div>
          </div>

          {/* Live Google Maps Site Pin Embed */}
          <div className="rounded-lg overflow-hidden border border-border bg-slate-950 h-[165px]">
            <iframe
              title="Site Location Google Map"
              className="w-full h-full border-0"
              loading="lazy"
              src={`https://maps.google.com/maps?q=${requirements.regulatory_context?.latitude ?? 6.9271},${requirements.regulatory_context?.longitude ?? 79.8612}&z=13&output=embed`}
            />
          </div>
        </div>
      </div>

      {/* 2. Land Extent & Building Profile */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-xl bg-card border border-border">
        <div>
          <Label className="text-xs font-semibold mb-1 block">Declared Land Extent</Label>
          <div className="flex gap-2">
            <Input
              type="number"
              min="0.1"
              step="0.1"
              value={requirements.declared_land_extent || ''}
              onChange={(e) => updateField('declared_land_extent', parseFloat(e.target.value) || 0)}
              className="text-sm"
              placeholder="e.g. 10"
            />
            <select
              value={requirements.declared_land_unit || 'perches'}
              onChange={(e) => updateField('declared_land_unit', e.target.value as any)}
              className="px-3 py-1.5 text-xs bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="perches">Perches</option>
              <option value="acres">Acres</option>
              <option value="sqft">Sq. Ft</option>
              <option value="sqm">Sq. Meters</option>
            </select>
          </div>
          <span className="text-[10px] text-muted-foreground mt-1 block">
            Actual land area: ~{statutoryAreaRecommendation.landAreaSqm} m² (Max 65% Ground Footprint: {statutoryAreaRecommendation.maxGroundCoverageSqm} m²)
          </span>
        </div>

        {/* Number of Storeys: clean numeric input (1 = Single Storey, 2..50 = Multi-Storey) */}
        <div>
          <Label className="text-xs font-semibold mb-1 block">Number of Storeys</Label>
          <div className="flex items-center gap-3">
            <Input
              type="number"
              min="1"
              max="50"
              value={requirements.storey_count || 1}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                if (!isNaN(val) && val >= 1 && val <= 50) {
                  updateField('storey_count', val);
                } else if (e.target.value === '') {
                  updateField('storey_count', 1);
                }
              }}
              className="w-24 text-center text-sm font-bold h-9 shrink-0"
              placeholder="1"
            />
            <span className="text-xs font-medium text-cyan-300">
              {(requirements.storey_count || 1) === 1
                ? 'Single Storey (Ground Floor)'
                : `${requirements.storey_count} Storeys (Ground + ${(requirements.storey_count || 1) - 1} Upper)`}
            </span>
          </div>
          {(() => {
            const reqStoreys = requirements.storey_count || 1;
            const landSqm = statutoryAreaRecommendation.landAreaSqm || 252.9;
            const roadW = requirements.regulatory_context?.road_width || 4.5;
            const maxPermitted = roadW < 3.0 || landSqm < 150 ? 2 : (roadW < 6.0 || landSqm < 250 ? 3 : (roadW < 9.0 ? 4 : 6));
            if (reqStoreys > maxPermitted) {
              return (
                <div className="mt-2 p-2.5 rounded-lg bg-destructive/15 border border-destructive/40 text-destructive text-[11px] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      UDA Regulatory Violation: {reqStoreys} Storeys Not Permitted
                    </p>
                    <p className="text-[10px] opacity-90 mt-0.5">
                      Maximum permitted for this land ({landSqm.toFixed(1)} m²) and access road ({roadW}m) under UDA Gazette 2235/54 is <strong>{maxPermitted} Storeys</strong>.
                    </p>
                  </div>
                </div>
              );
            }
            return null;
          })()}
        </div>

        <div>
          <Label className="text-xs font-semibold mb-1 block">Drawing Scale Ratio</Label>
          <Input
            type="text"
            value={requirements.drawing_scale || '1:100'}
            onChange={(e) => updateField('drawing_scale', e.target.value)}
            className="text-xs"
            placeholder="1:100"
          />
        </div>

        {/* Intelligent Statutory GFA Area calculation */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <Label className="text-xs font-semibold block">Preferred Total Building Area (m²)</Label>
            <button
              type="button"
              onClick={() => updateField('preferred_total_building_area', statutoryAreaRecommendation.recommendedGfa)}
              className="text-[10px] text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1 transition-colors"
              title="Automatically calculate optimal building area under Sri Lanka UDA 65% coverage rules"
            >
              <Calculator className="w-3 h-3" />
              Auto UDA ({statutoryAreaRecommendation.recommendedGfa} m²)
            </button>
          </div>
          <div className="relative">
            <Input
              type="number"
              step="5"
              value={requirements.preferred_total_building_area || ''}
              onChange={(e) => updateField('preferred_total_building_area', parseFloat(e.target.value) || undefined)}
              className="text-xs"
              placeholder={`e.g. ${statutoryAreaRecommendation.recommendedGfa}`}
            />
          </div>
          <span className="text-[10px] text-muted-foreground mt-1 block">
            UDA permissible total floor area for {requirements.storey_count || 1} floor(s): ~{statutoryAreaRecommendation.recommendedGfa} m²
          </span>
        </div>
      </div>

      {/* 3. Roof Style & Architectural Preferences */}
      <div className="p-4 rounded-xl bg-card border border-border space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-border/50">
          <div className="flex items-center gap-2">
            <Home className="w-4 h-4 text-primary" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">
              Roof Style & Architectural Preferences
            </h4>
          </div>
          <span className="text-[11px] text-muted-foreground font-mono">
            {requirements.roof_preference?.roof_type || 'flat_slab'}
          </span>
        </div>

        {/* Modern Visual Roof Style Selector */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {(
            [
              { id: 'flat_slab', label: 'Flat Slab', sub: 'Modern Minimal' },
              { id: 'accessible_rooftop', label: 'Rooftop Terrace', sub: 'With Parapet' },
              { id: 'gable', label: 'Gable Roof', sub: 'Dual Pitch' },
              { id: 'hip', label: 'Hip Roof', sub: '4-Side Slope' },
            ] as const
          ).map((rf) => {
            const active = (requirements.roof_preference?.roof_type || 'flat_slab') === rf.id;
            return (
              <button
                key={rf.id}
                type="button"
                onClick={() => {
                  const currentPref = requirements.roof_preference || {
                    roof_type: 'flat_slab',
                    pitch_angle_deg: 0,
                    overhang_m: 0.6,
                    rooftop_access: false,
                    drainage_preference: 'concealed_gutters',
                  };
                  updateField('roof_preference', {
                    ...currentPref,
                    roof_type: rf.id,
                    pitch_angle_deg: rf.id === 'flat_slab' || rf.id === 'accessible_rooftop' ? 0 : 18.0,
                    rooftop_access: rf.id === 'accessible_rooftop',
                  });
                }}
                className={`p-2.5 rounded-xl border text-left transition-all ${
                  active
                    ? 'bg-cyan-500/15 border-cyan-400 text-cyan-200 shadow-sm'
                    : 'bg-background/60 border-border text-muted-foreground hover:border-slate-600 hover:text-foreground'
                }`}
              >
                <div className="font-semibold text-xs">{rf.label}</div>
                <div className="text-[10px] opacity-75">{rf.sub}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3B. Vehicle Parking / Garage Mode & Front Verandah (Isthoppuwa) */}
      <div className="p-4 rounded-xl bg-card border border-border space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-border/50">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">
              🚗 Vehicle Parking / Garage Mode &amp; Entrance Porch
            </h4>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Choose whether parking is attached next to the Front Verandah (Isthoppuwa), external in the yard, or not needed.
            </p>
          </div>
          <span className="text-[11px] font-mono text-cyan-400">
            {requirements.parking_type || 'none'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          {(
            [
              {
                id: 'none',
                title: 'No Parking Needed',
                sub: 'Zero garage space allocated',
              },
              {
                id: 'internal',
                title: 'Internal (Attached Car Porch)',
                sub: 'Attached next to Front Verandah, outside Main Door',
              },
              {
                id: 'external',
                title: 'External (Outdoor Yard)',
                sub: 'Detached in open yard — NOT carved in floor plan',
              },
            ] as const
          ).map((pm) => {
            const curMode = requirements.parking_type || ((requirements.parking_capacity || 0) > 0 ? 'internal' : 'none');
            const active = curMode === pm.id;
            return (
              <button
                key={pm.id}
                type="button"
                onClick={() => {
                  const cleanedRooms =
                    pm.id === 'internal'
                      ? requirements.rooms
                      : requirements.rooms.filter((r) => r.type !== 'garage_parking');
                  onChange({
                    ...requirements,
                    rooms: cleanedRooms,
                    parking_type: pm.id,
                    parking_capacity: pm.id === 'none' ? 0 : Math.max(1, requirements.parking_capacity || 1),
                  });
                }}
                className={`p-3 rounded-xl border text-left transition-all ${
                  active
                    ? 'bg-cyan-500/15 border-cyan-400 text-cyan-200 shadow-sm'
                    : 'bg-background/60 border-border text-muted-foreground hover:border-slate-600 hover:text-foreground'
                }`}
              >
                <div className="font-semibold text-xs">{pm.title}</div>
                <div className="text-[10px] opacity-80 mt-0.5 leading-snug">{pm.sub}</div>
              </button>
            );
          })}
        </div>

        {(requirements.parking_type === 'internal' || (!requirements.parking_type && (requirements.parking_capacity || 0) > 0)) && (
          <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-xs">
            <span className="text-cyan-200 font-medium">
              Attached Car Porch Capacity (placed strictly beside Front Verandah, outside Living Room):
            </span>
            <div className="flex items-center gap-1.5">
              {[1, 2].map((bays) => (
                <button
                  key={bays}
                  type="button"
                  onClick={() => updateField('parking_capacity', bays)}
                  className={`px-2.5 py-1 rounded-md font-semibold text-xs border ${
                    (requirements.parking_capacity || 1) === bays
                      ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                      : 'bg-background border-border text-foreground'
                  }`}
                >
                  {bays} {bays === 1 ? 'Vehicle' : 'Vehicles'}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 4. Modern User-Friendly Room Programme Builder */}
      <div className="space-y-4 p-4 rounded-xl bg-card border border-border">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/50">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
              <Layers className="w-4 h-4 text-primary" />
              Room Programme &amp; Lifestyle Preferences
            </h4>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Pick your rooms cleanly — you can drag, resize, add, or delete any room later on the 2D CAD plan.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={populateStandardProgramme}
            className="text-xs h-8 gap-1.5 shrink-0 font-semibold border-primary/40 text-primary hover:bg-primary/10"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Auto-Fill Standard
          </Button>
        </div>

        {/* Modern +/- Quick Stepper Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            { label: 'Master Bed', count: bedroomSummary.master, type: 'master_bedroom', name: 'Master Bedroom', area: 16, fl: '1' },
            { label: 'Bedrooms', count: bedroomSummary.standard, type: 'bedroom', name: 'Bedroom', area: 12, fl: '1' },
            { label: 'Attached Bath', count: bathroomSummary.attached, type: 'attached_bathroom', name: 'Attached Bathroom', area: 4.5, fl: '1' },
            { label: 'Common Bath', count: bathroomSummary.common, type: 'common_bathroom', name: 'Common Bathroom', area: 3.5, fl: '0' },
          ].map((item) => (
            <div key={item.type} className="p-3 rounded-xl bg-background/70 border border-border flex flex-col justify-between gap-2">
              <span className="text-[11px] font-semibold text-muted-foreground">{item.label}</span>
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => adjustQuickRoomCount(item.type, -1, item.name, item.area, item.fl)}
                  className="w-7 h-7 rounded-lg bg-muted hover:bg-muted/80 text-foreground font-bold text-sm flex items-center justify-center"
                >
                  −
                </button>
                <span className="text-base font-bold font-mono text-foreground">{item.count}</span>
                <button
                  type="button"
                  onClick={() => adjustQuickRoomCount(item.type, 1, item.name, item.area, item.fl)}
                  className="w-7 h-7 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 font-bold text-sm flex items-center justify-center"
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Floor-by-Floor Room Assignment (Bedrooms, Common Baths, Study, Balcony, Living, Kitchen) */}
        {requirements.rooms.some((r) => r.type !== 'attached_bathroom') && (
          <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
            <div className="text-[11px] font-semibold text-cyan-300 flex flex-wrap items-center justify-between gap-1">
              <span>🏠 Floor-by-Floor Room Assignment (Select Floor for Each Room)</span>
              <span className="text-[10px] font-mono text-slate-400">
                {Array.from({ length: Math.max(1, requirements.storey_count || 1) })
                  .map((_, fIdx) => {
                    const cnt = requirements.rooms
                      .filter((r) => String(r.floor_preference ?? '0') === String(fIdx))
                      .reduce((s, r) => s + (r.quantity || 1), 0);
                    return `${floorLabels[fIdx] || `Floor ${fIdx}`}: ${cnt} rooms`;
                  })
                  .join(' • ')}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {requirements.rooms
                .filter((r) => r.type !== 'attached_bathroom')
                .map((rm) => (
                  <div
                    key={rm.id}
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-background/80 border border-border text-xs"
                  >
                    <span className="text-[11px] font-medium text-foreground">
                      {rm.custom_name || rm.type.replace(/_/g, ' ')}
                      {(rm.quantity || 1) > 1 ? ` (×${rm.quantity})` : ''}
                    </span>
                    <select
                      value={String(rm.floor_preference ?? '0')}
                      onChange={(e) => {
                        const newFl = e.target.value;
                        const updatedRooms = requirements.rooms.map((r) =>
                          r.id === rm.id || r.attached_to_room_id === rm.id
                            ? { ...r, floor_preference: newFl }
                            : r
                        );
                        onChange({ ...requirements, rooms: updatedRooms });
                      }}
                      className="bg-card border border-cyan-500/40 rounded px-2 py-0.5 text-[11px] text-cyan-300 font-medium"
                    >
                      {Array.from({ length: Math.max(1, requirements.storey_count || 1) }).map((_, fIdx) => (
                        <option key={fIdx} value={String(fIdx)}>
                          {floorLabels[fIdx] || `Floor ${fIdx}`}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeRoom(rm.id)}
                      className="text-slate-500 hover:text-rose-400 text-[11px] ml-0.5"
                      title={`Remove ${rm.custom_name || rm.type}`}
                    >
                      ✕
                    </button>
                  </div>
                ))}
            </div>
            {/* Quick Add Extra Rooms on Any Floor (Upper Living, Upper Kitchen, Balcony, Study) */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-800/80">
              <span className="text-[10px] text-slate-400 mr-1">Quick Add:</span>
              {[
                { type: 'verandah', label: '+ Verandah (Isthoppuwa)' },
                { type: 'living_room', label: '+ Living Area' },
                { type: 'kitchen', label: '+ Kitchen' },
                { type: 'balcony', label: '+ Balcony' },
                { type: 'study_office', label: '+ Study / Office' },
              ].map((qa) => (
                <button
                  key={qa.type}
                  type="button"
                  onClick={() => addRoom(qa.type)}
                  className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-cyan-500/20 border border-slate-700 hover:border-cyan-500/40 text-[10px] text-slate-200 hover:text-cyan-200"
                >
                  {qa.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Attached Bathroom -> Parent Bedroom & Floor Assignment Bar (Always visible when Attached Baths > 0) */}
        {requirements.rooms.some((r) => r.type === 'attached_bathroom') && (
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
            <div className="text-[11px] font-semibold text-amber-300 flex items-center justify-between">
              <span>🚿 Attached Bathroom Assignment (Which Floor &amp; Bedroom?)</span>
              <span className="text-[10px] text-amber-200/75">Door connects strictly to selected bedroom</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {requirements.rooms
                .filter((r) => r.type === 'attached_bathroom')
                .map((bath, bIdx) => {
                  const bedrooms = requirements.rooms.filter((r) => r.type === 'master_bedroom' || r.type === 'bedroom');
                  return (
                    <div
                      key={bath.id}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-background/80 border border-border text-xs"
                    >
                      <span className="text-[11px] font-medium text-amber-300">
                        Attached Bath {bIdx + 1} →
                      </span>
                      <select
                        value={bath.attached_to_room_id || bedrooms[0]?.id || ''}
                        onChange={(e) => {
                          const targetBed = bedrooms.find((b) => b.id === e.target.value);
                          updateRoom(bath.id, {
                            attached_to_room_id: e.target.value,
                            floor_preference: targetBed?.floor_preference ?? bath.floor_preference,
                          });
                        }}
                        className="bg-card border border-border rounded px-2 py-0.5 text-[11px] text-foreground font-medium"
                      >
                        {bedrooms.length === 0 ? (
                          <option value="">Add a Bedroom first</option>
                        ) : (
                          bedrooms.map((bed, idx) => {
                            const flIdx = parseInt(String(bed.floor_preference ?? '0'), 10) || 0;
                            const flLabel = floorLabels[flIdx] || `Floor ${flIdx}`;
                            return (
                              <option key={bed.id} value={bed.id}>
                                {bed.custom_name || (bed.type === 'master_bedroom' ? `Master Bed ${idx + 1}` : `Bedroom ${idx + 1}`)} ({flLabel})
                              </option>
                            );
                          })
                        )}
                      </select>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* Modern 1-Click Lifestyle Feature Chips */}
        <div className="flex flex-wrap gap-2">
          {[
            { label: 'Open-Plan Living', checked: requirements.open_plan_living_dining || false, toggle: () => updateField('open_plan_living_dining', !requirements.open_plan_living_dining) },
            { label: 'Separate Kitchen', checked: requirements.separate_kitchen ?? true, toggle: () => updateField('separate_kitchen', !(requirements.separate_kitchen ?? true)) },
            { label: 'Study / Office', checked: requirements.study_office_requirement || false, toggle: () => updateField('study_office_requirement', !requirements.study_office_requirement) },
            { label: 'Balcony Space', checked: requirements.balcony_requirement || false, toggle: () => updateField('balcony_requirement', !requirements.balcony_requirement) },
          ].map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={chip.toggle}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                chip.checked
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-background/60 border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {chip.checked ? '✓ ' : '+ '}{chip.label}
            </button>
          ))}
        </div>

        {/* Collapsible Advanced Room & Floor Table */}
        <div className="pt-1 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setShowAdvancedRooms((v) => !v)}
            className="text-[11px] font-semibold text-cyan-400 hover:underline"
          >
            {showAdvancedRooms ? '▾ Hide Individual Room Sizes & Floor Assignments' : '▸ Customize Individual Room Sizes & Floors (Optional)'}
          </button>
          <span className="text-[11px] font-mono text-muted-foreground">
            Min Area: <strong className="text-foreground">{requirements.rooms.reduce((s, r) => s + (r.preferred_min_area || 0) * (r.quantity || 1), 0).toFixed(0)} m²</strong>
          </span>
        </div>

        {showAdvancedRooms && (
          <div className="space-y-2 pt-2 border-t border-border/50">
            <div className="flex justify-end">
              <Button type="button" variant="outline" size="sm" onClick={() => addRoom('bedroom')} className="text-xs h-7 gap-1">
                <Plus className="w-3 h-3" /> Add Custom Room
              </Button>
            </div>
            <div className="overflow-x-auto overflow-y-auto max-h-[340px] border border-border/60 rounded-xl p-1 bg-background/50">
              <div className="min-w-[640px] space-y-1.5 p-1">
                {requirements.rooms.map((room) => (
                  <div key={room.id} className="flex items-center gap-2 p-2 rounded-lg bg-card border border-border/80 text-xs">
                    <select
                      value={room.type}
                      onChange={(e) => {
                        const opt = COMMON_ROOM_OPTIONS.find((o) => o.type === e.target.value);
                        updateRoom(room.id, { type: e.target.value, custom_name: opt?.label || e.target.value, preferred_min_area: opt?.defaultArea || 10 });
                      }}
                      className="w-[140px] bg-background border border-border rounded px-2 py-1 text-foreground font-medium"
                    >
                      {COMMON_ROOM_OPTIONS.map((opt) => (
                        <option key={opt.type} value={opt.type}>{opt.label}</option>
                      ))}
                    </select>
                    <span className="text-[10px] text-muted-foreground">Qty:</span>
                    <input
                      type="number"
                      min="1"
                      max="6"
                      value={room.quantity || 1}
                      onChange={(e) => updateRoom(room.id, { quantity: parseInt(e.target.value) || 1 })}
                      className="w-12 px-1.5 py-1 text-xs bg-background border border-border rounded text-center"
                    />
                    <span className="text-[10px] text-muted-foreground">Min:</span>
                    <input
                      type="number"
                      min="2"
                      step="0.5"
                      value={room.preferred_min_area || ''}
                      onChange={(e) => updateRoom(room.id, { preferred_min_area: parseFloat(e.target.value) || 0 })}
                      className="w-14 px-1.5 py-1 text-xs bg-background border border-border rounded text-center"
                    />
                    <span className="text-[10px] text-muted-foreground">m²</span>
                    <select
                      value={String(room.floor_preference ?? 'auto')}
                      onChange={(e) => updateRoom(room.id, { floor_preference: e.target.value })}
                      className="bg-background border border-border rounded px-2 py-1 text-foreground text-[11px]"
                    >
                      <option value="auto">Auto Floor</option>
                      {Array.from({ length: requirements.storey_count || 1 }).map((_, fIdx) => (
                        <option key={fIdx} value={String(fIdx)}>{floorLabels[fIdx] || `Floor ${fIdx}`}</option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeRoom(room.id)}
                      className="h-7 w-7 p-0 ml-auto text-muted-foreground hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 5. Collapsible Entrance Orientation & Adjacencies (Optional) */}
      <div className="p-3.5 rounded-xl bg-card border border-border space-y-3">
        <button
          type="button"
          onClick={() => setShowAdvancedOrientation((v) => !v)}
          className="w-full flex items-center justify-between text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          <span className="flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-primary" />
            Entrance Orientation &amp; Room Adjacencies (Optional — Default: Road Frontage)
          </span>
          <span className="text-cyan-400 text-[11px]">{showAdvancedOrientation ? 'Hide ▴' : 'Customize ▾'}</span>
        </button>

        {showAdvancedOrientation && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-border/50 text-xs">
            <div>
              <Label className="text-[11px] text-muted-foreground">Main Entrance Orientation</Label>
              <select
                value={requirements.preferred_entrance_orientation || 'road_frontage'}
                onChange={(e) => updateField('preferred_entrance_orientation', e.target.value)}
                className="w-full mt-1 px-2.5 py-1.5 text-xs bg-background border border-border rounded text-foreground"
              >
                <option value="road_frontage">Road Frontage (Recommended)</option>
                <option value="north">North Facing</option>
                <option value="south">South Facing</option>
                <option value="east">East Facing (Morning Sun)</option>
                <option value="west">West Facing</option>
              </select>
            </div>
            <div>
              <Label className="text-[11px] text-muted-foreground">Building Orientation Preference</Label>
              <select
                value={requirements.building_orientation_preference || 'road_facing'}
                onChange={(e) => updateField('building_orientation_preference', e.target.value)}
                className="w-full mt-1 px-2.5 py-1.5 text-xs bg-background border border-border rounded text-foreground"
              >
                <option value="road_facing">Align with Road Frontage</option>
                <option value="north_facing">Align with Solar North</option>
              </select>
            </div>
          </div>
        )}
      </div>
      <Button
        type="button"
        onClick={onSave}
        disabled={isSaving}
        className="w-full electric-glow text-xs"
      >
        {isSaving ? "Saving..." : "Save Requirements & Regulatory Context"}
      </Button>
    </div>
  );
};
