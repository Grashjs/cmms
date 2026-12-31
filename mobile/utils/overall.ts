import { FileType } from '../models/file';
import type { IFile } from '../models/file';
import { OfflineError } from '../offline/types';
import type { WorkOrderCreationInput } from '../offline/types';
import { assertSessionGeneration } from '../offline/sessionBridge';
import Meter from '../models/meter';
import { FilterField, SearchCriteria, SearchOperator } from '../models/page';
import React from 'react';
import { sameDay } from './dates';
import { Priority, WorkOrderStatus } from '../models/workOrder';
import { MD3Theme } from 'react-native-paper';
import mime from 'mime';
import ImagePicker from 'expo-image-picker';
import { NativeSyntheticEvent } from 'react-native/Libraries/Types/CoreEventTypes';
import { NativeScrollEvent } from 'react-native/Libraries/Components/ScrollView/ScrollView';
import { Paths } from 'type-fest';

export const canAddReading = (meter: Meter): boolean => {
  if (!meter) {
    return false;
  }
  if (!meter.nextReading) return true;

  return new Date() >= new Date(meter.nextReading);
};

export const getImageAndFiles = (
  files: { id: number; type: FileType }[],
  imageFallback?
) => {
  return {
    image: files.find((file) => file.type === 'IMAGE')
      ? { id: files.find((file) => file.type === 'IMAGE').id }
      : imageFallback ?? null,
    files: files
      .filter((file) => file.type !== 'IMAGE')
      .map((file) => {
        return { id: file.id };
      })
  };
};

export const getNextOccurence = (date: Date, days: number): Date => {
  const incrementDays = (date: Date, days: number) => {
    date.setDate(date.getDate() + days);
    return date;
  };
  let result = date;
  if (result > new Date()) {
    result = incrementDays(result, days);
  } else
    while (result < new Date()) {
      result = incrementDays(result, days);
    }
  return result;
};

export const getRandomColor = () => {
  var letters = '0123456789ABCDEF';
  var color = '#';
  for (var i = 0; i < 6; i++) {
    color += letters[Math.floor(Math.random() * 16)];
  }
  return color;
};

export const pushOrRemove = (array: string[], push: boolean, value: string) => {
  if (push) {
    array.push(value);
  } else {
    const index = array.findIndex((element) => element === value);
    if (index !== -1) array.splice(index, 1);
  }
  return array;
};

type Primitive =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | Date
  | Function;

type SearchPaths<T> = T extends Primitive
  ? never
  : {
      [K in keyof T & string]: T[K] extends Primitive
        ? K
        : T[K] extends readonly (infer U)[]
        ? K | `${K}.${SearchPaths<U>}`
        : T[K] extends object
        ? K | `${K}.${SearchPaths<T[K]>}`
        : K;
    }[keyof T & string];
export const onSearchQueryChange = <T>(
  query,
  criteria: SearchCriteria,
  setCriteria: React.Dispatch<React.SetStateAction<SearchCriteria>>,
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>,
  fieldsToSearch: SearchPaths<T>[]
) => {
  let newFilterFields: FilterField[] = [...criteria.filterFields];

  newFilterFields = newFilterFields.filter(
    // @ts-ignore
    (filterField) => !fieldsToSearch.includes(filterField.field)
  );
  const firstField = fieldsToSearch.shift();
  setSearchQuery(query);
  if (query) {
    newFilterFields = [
      ...newFilterFields,
      {
        field: firstField,
        value: query,
        operation: 'cn' as SearchOperator,
        alternatives: fieldsToSearch.map((field) => ({
          field,
          operation: 'cn' as SearchOperator,
          value: query
        }))
      }
    ];
  }
  setCriteria((prevState) => ({ ...prevState, filterFields: newFilterFields }));
};

export const getPriorityColor = (
  priority: Priority,
  theme: MD3Theme
): string => {
  switch (priority) {
    case 'NONE':
      return theme.colors.tertiary;
    case 'LOW':
      // @ts-ignore
      return theme.colors.info;
    case 'MEDIUM':
      // @ts-ignore
      return theme.colors.warning;
    case 'HIGH':
      return theme.colors.error;
  }
};
export type ExtendedWorkOrderStatus =
  | WorkOrderStatus
  | 'LATE_WO'
  | 'TODAY_WO'
  | 'HIGH_WO';
export const getStatusColor = (
  status: ExtendedWorkOrderStatus,
  theme: MD3Theme
): string => {
  switch (status) {
    case 'OPEN':
      return theme.colors.tertiary;
    case 'IN_PROGRESS':
      // @ts-ignore
      return theme.colors.success;
    case 'ON_HOLD':
      // @ts-ignore
      return theme.colors.warning;
    case 'LATE_WO':
      return theme.colors.error;
    case 'TODAY_WO':
      return theme.colors.primary;
    case 'HIGH_WO':
      return theme.colors.error;
    case 'COMPLETE':
      return 'black';
  }
};

export function readFileAsync(file: Blob) {
  return new Promise((resolve, reject) => {
    let reader = new FileReader();

    reader.onload = () => {
      resolve(reader.result);
    };

    reader.onerror = reject;

    reader.readAsArrayBuffer(file);
  });
}

export function formatImages(
  result: ImagePicker.ImagePickerResult
): { uri: string; name: string; type: string }[] {
  return result.assets.map((asset) => {
    const fileName = asset.uri.split('/')[asset.uri.split('/').length - 1];
    return {
      uri: asset.uri,
      name: fileName,
      type: mime.getType(fileName)
    };
  });
}

export const isCloseToBottom = ({
  layoutMeasurement,
  contentOffset,
  contentSize
}: NativeSyntheticEvent<NativeScrollEvent>['nativeEvent']) => {
  const threshold = layoutMeasurement.height * 0.5;
  return (
    layoutMeasurement.height + contentOffset.y >= contentSize.height - threshold
  );
};

export interface FileUploadInput {
  files: { id: number; type: FileType }[];
  image: { id: number; type: FileType } | File[];
}

export interface FileUploadOutput {
  image?: { id: number } | null;
  files: Array<{ id: number }>;
}
export const handleFileUpload = async (
  formattedValues: FileUploadInput,
  uploadFiles: (
    files: any[],
    images: any[]
  ) => Promise<{ id: number; type: FileType }[]>
): Promise<FileUploadOutput> => {
  const filesToUpload = formattedValues.files.filter((file) => !file.id);
  const existingFiles = formattedValues.files.filter((file) => file.id);

  const existingImage =
    formattedValues.image && 'id' in formattedValues.image
      ? formattedValues.image
      : null;

  const uploadedFiles = await uploadFiles(
    filesToUpload,
    existingImage ? [] : (formattedValues.image as File[])
  );

  const imageAndFiles = getImageAndFiles([...existingFiles, ...uploadedFiles]);

  return {
    image: existingImage || imageAndFiles.image,
    files: imageAndFiles.files
  };
};

export async function formatWorkOrderCompletion(
  values: Record<string, any>,
  upload: (files: IFile[], images: IFile[], hidden: boolean) =>
    Promise<{ id: number; type: FileType }[]>,
  generation: number
): Promise<WorkOrderCreationInput['completion']> {
  const files: (IFile & { id?: number })[] = values.files ?? [];
  const image: IFile & { id?: number } = values.image?.[0];
  const newFiles = files.filter(({ id }) => !id);
  const uploadedFiles = newFiles.length ? await upload(newFiles, [], true) : [];
  assertSessionGeneration(generation);
  const uploadedImage = image && !image.id ? await upload([], [image], true) : [];
  assertSessionGeneration(generation);
  const { files: fileIds, image: imageId } = getImageAndFiles([...uploadedFiles, ...uploadedImage]);
  if (fileIds.length !== newFiles.length || (image && !image.id && !imageId))
    throw new OfflineError('INVALID_RESPONSE');
  const select = (item?: { value: number; label: string }) =>
    item && { id: Number(item.value), name: item.label };
  let nextFile = 0;
  return {
    primaryUser: select(values.primaryUser),
    assignedTo: values.assignedTo?.map(select),
    team: select(values.team),
    category: select(values.category),
    image: image && { id: image.id ?? imageId.id, name: image.name },
    files: files.map((file) => ({
      id: file.id ?? fileIds[nextFile++].id,
      name: file.name
    }))
  };
}
