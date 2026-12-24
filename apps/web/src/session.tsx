import { createContext, useContext } from 'react';
import type { Me, Permission } from '@school/shared';
import { useLoad } from './api.ts';

export const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext)!;
export function useCan() {
  const { permissions } = useMe();
  return (...any: Permission[]) => any.some((p) => permissions.includes(p));
}

export interface Named { id: string; name: string }
export interface Structure {
  schoolName: string;
  years: { id: string; year: number; current: boolean; terms: { id: string; number: number; startsOn: string; endsOn: string }[] }[];
  departments: (Named & { headId: string | null })[];
  subjects: (Named & { code: string; departmentId: string; kind: string; lendsItems: boolean })[];
  teachers: Named[];
  streams: (Named & { level: number; final: boolean; classes: (Named & { classTeacherId: string | null; size: number })[]; groups: (Named & { classId: string | null; subjectId: string; teacherId: string | null; size: number })[] })[];
}
export const useStructure = () => useLoad<Structure>('/structure');
export const classesOf = (s: Structure) => s.streams.flatMap((x) => x.classes.map((c) => ({ ...c, streamId: x.id, name: `${x.name} ${c.name}` })));

export interface StudentSummary { id: string; admissionNo: string; name: string; status: string; class: string | null; classId: string | null }
