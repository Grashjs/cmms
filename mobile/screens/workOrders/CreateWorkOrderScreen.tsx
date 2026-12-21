import { RootStackScreenProps } from '../../types';
import { View } from '../../components/Themed';
import Form from '../../components/form';
import * as Yup from 'yup';
import { StyleSheet } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import {
  getCustomFieldsIFields,
  getCustomFieldsRequiredShape,
  IField
} from '../../models/form';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CompanySettingsContext } from '../../contexts/CompanySettingsContext';
import {
  formatWorkOrderCompletion,
  getImageAndFiles
} from '../../utils/overall';
import { useDispatch, useSelector } from '../../store';
import { addWorkOrder } from '../../slices/workOrder';
import { CustomSnackBarContext } from '../../contexts/CustomSnackBarContext';
import {
  formatLocalWorkOrderValues,
  formatWorkOrderValues,
  getLocalWorkOrderForm,
  getWorkOrderCompletionValues,
  getWorkOrderFields
} from '../../utils/fields';
import {
  formatCustomFields,
  getTaskFromTaskBase
} from '../../utils/formatters';
import { assetStatuses } from '../../models/asset';
import { useAppTheme } from '../../custom-theme';
import { getErrorMessage } from '../../utils/api';
import { CustomFieldEntityType } from '../../models/customField';
import useUnsavedChanges from '../../hooks/useUnsavedChanges';
import { useOffline } from '../../offline/OfflineProvider';
import { useWorkOrderCreationOptions, useWorkOrderCreations } from '../../offline/hooks';
import { offlineErrorKey } from '../../offline/errors';
import {
  assertSessionGeneration,
  sessionGeneration
} from '../../offline/sessionBridge';
import type { WorkOrderCreationOptions } from '../../offline/types';
import type { Task } from '../../models/tasks';

export default function CreateWorkOrderScreen({
  navigation,
  route
}: RootStackScreenProps<'AddWorkOrder'>) {
  const { t } = useTranslation();
  const [isFormDirty, setIsFormDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const theme = useAppTheme();
  const { uploadFiles, getWOFieldsAndShapes } = useContext(
    CompanySettingsContext
  );
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const dispatch = useDispatch();
  const { customFields } = useSelector((state) => state.customFields);
  const offline = useOffline();
  const generation = useRef(sessionGeneration()).current;
  const { offlineCreation, localCreationId, asset, location } =
    route.params ?? {};
  const saveLocally = !!(offlineCreation || localCreationId);
  const creation = useWorkOrderCreations(!!localCreationId).find(
    (item) => item.id === localCreationId
  );
  const draft = creation?.status === 'DRAFT' ? creation.input : undefined;
  const draftTasks = useMemo(
    () =>
      (draft?.tasks ?? []).map((definition, index) => ({
        ...getTaskFromTaskBase({
          id: index + 1,
          label: definition.label,
          taskType: definition.taskType,
          options: definition.options?.map((label, id) => ({ id, label }))
        }),
        id: index + 1
      })),
    [draft?.tasks]
  );
  const completingOnline = !!draft && offline.networkAvailable;
  const [options, setOptions] = useState<WorkOrderCreationOptions>();
  const catalogue = useWorkOrderCreationOptions(saveLocally && !completingOnline);
  const [initializationError, setInitializationError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!saveLocally) return;
    let active = true;
    setInitializationError(undefined);
    offline
      .beginWorkOrderCreation()
      .then((choices) => {
        if (active && generation === sessionGeneration()) setOptions(choices);
      })
      .catch((error) => {
        if (active && generation === sessionGeneration())
          setInitializationError(offlineErrorKey(error));
      });
    return () => {
      active = false;
      if (generation === sessionGeneration()) offline.endWorkOrderCreation();
    };
  }, [saveLocally, localCreationId, generation, attempt]);

  useUnsavedChanges(navigation, isFormDirty);
  useEffect(() => {
    if (saved && !isFormDirty && generation === sessionGeneration())
      navigation.goBack();
  }, [saved, isFormDirty, generation, navigation]);

  const workOrderCustomFields =
    saveLocally && !completingOnline
      ? options?.customFields ?? []
      : customFields;
  const [fields, shape] = getWOFieldsAndShapes(
    [
      ...getWorkOrderFields(t),
      ...getCustomFieldsIFields(
        workOrderCustomFields,
        CustomFieldEntityType.WORK_ORDER
      )
    ],
    {
      title: Yup.string().required(t('required_wo_title')),
      ...getCustomFieldsRequiredShape(
        workOrderCustomFields,
        CustomFieldEntityType.WORK_ORDER,
        t
      )
    },
    saveLocally
  );
  const localForm = saveLocally
    ? getLocalWorkOrderForm(
        fields,
        shape,
        t('required_field'),
        completingOnline,
        {
          assets: (catalogue ?? options)?.assets ?? [],
          message: t('select_asset_location')
        }
      )
    : undefined;
  const missingOnlineFields =
    localForm?.hiddenFields.filter(({ required }) => required) ?? [];
  const incomplete = missingOnlineFields.length > 0;
  const ready =
    !saveLocally ||
    (options && offline.readable && (!localCreationId || draft));
  const selectedAsset = draft?.assetId
    ? options?.assets.find(({ id }) => id === draft.assetId) ?? {
        id: draft.assetId,
        name: '#' + draft.assetId
      }
    : asset;
  const selectedLocation = draft?.locationId
    ? options?.locations.find(({ id }) => id === draft.locationId) ?? {
        id: draft.locationId,
        name: '#' + draft.locationId
      }
    : location;

  const finishCreation = (message: string) => {
    setIsFormDirty(false);
    showSnackBar(t(message), 'success');
    setSaved(true);
  };

  if (generation !== sessionGeneration()) return null;

  return (
    <View style={styles.container}>
      {!ready ? (
        initializationError ? (
          <>
            <Text>{t(initializationError)}</Text>
            <Button onPress={() => setAttempt(attempt + 1)}>
              {t('retry')}
            </Button>
          </>
        ) : (
          <Text>{t(creation ? 'offline_work_to_review' : 'loading')}</Text>
        )
      ) : (
        <>
          {incomplete && (
            <Text>
              {t('offline_connected_required')}
              {'\n' + missingOnlineFields.map(({ label }) => label).join(', ')}
            </Text>
          )}
          <Form
            fields={
              localForm?.fields ?? [
                ...fields,
                {
                  name: 'assetStatus',
                  type: 'select',
                  label: t('asset_status'),
                  placeholder: t('select_asset_status'),
                  items: assetStatuses.map((status) => ({
                    label: t(status.status),
                    value: status.status,
                    color: status.color(theme)
                  }))
                } as IField
              ]
            }
            validation={localForm?.validation ?? Yup.object().shape(shape)}
            navigation={navigation}
            submitText={incomplete ? 'offline_save_to_complete_online' : 'save'}
            offlineWorkOrderCreation={
              saveLocally ? (completingOnline ? 'connected' : 'local') : undefined
            }
            preserveFileIds={completingOnline}
            readOnly={saveLocally && !offline.writable}
            submitDisabled={saveLocally && !offline.writable}
            values={{
              ...draft,
              requiredSignature: draft?.requiredSignature ?? false,
              dueDate: draft?.dueDate ?? null,
              location: selectedLocation
                ? {
                    label: selectedLocation.name,
                    value: selectedLocation.id.toString()
                  }
                : null,
              asset: selectedAsset
                ? {
                    label: selectedAsset.name,
                    value: selectedAsset.id.toString()
                  }
                : null,
              estimatedDuration: draft?.estimatedDuration ?? 1,
              ...getWorkOrderCompletionValues(draft?.completion),
              ...(draft && {
                tasks: draftTasks,
                ...Object.fromEntries(
                  draft.customFields.map(({ id, value }) => [
                    'customField_' + id,
                    value
                  ])
                )
              })
            }}
            onChange={() => setIsFormDirty(true)}
            onSubmit={async (values) => {
              if (generation !== sessionGeneration()) return;
              if (
                localForm &&
                !completingOnline &&
                localForm.hiddenFields.some(({ name }) => {
                  const value = values[name];
                  return Array.isArray(value) ? value.length > 0 : !!value;
                })
              ) {
                showSnackBar(t('offline_connected_required'), 'info');
                return;
              }
              const formatted = formatCustomFields(
                formatWorkOrderValues(values)
              );
              try {
                let message = 'wo_create_success';
                if (localForm) {
                  if (!offline.writable) return;
                  const input = {
                    ...formatLocalWorkOrderValues(formatted),
                    tasks: formatted.tasks.map(({ taskBase }: Task) => ({
                      label: taskBase.label.trim(),
                      taskType: taskBase.taskType,
                      ...(taskBase.taskType === 'MULTIPLE' && {
                        options: taskBase.options?.map(({ label }) =>
                          label.trim()
                        )
                      })
                    })),
                    completion: draft?.completion
                  };
                  if (completingOnline && !incomplete)
                    input.completion = await formatWorkOrderCompletion(
                      values,
                      uploadFiles,
                      generation
                    );
                  await offline.commitWorkOrderCreation(
                    input,
                    localCreationId,
                    incomplete
                  );
                  message = incomplete
                    ? 'offline_draft_saved'
                    : 'offline_queued';
                } else {
                  const uploaded = await uploadFiles(
                    formatted.files,
                    formatted.image
                  );
                  assertSessionGeneration(generation);
                  await dispatch(
                    addWorkOrder({ ...formatted, ...getImageAndFiles(uploaded) })
                  );
                }
                assertSessionGeneration(generation);
                finishCreation(message);
              } catch (error) {
                if (generation !== sessionGeneration()) return;
                if (localForm) offline.reportError(error);
                else
                  showSnackBar(
                    getErrorMessage(error, t('wo_create_failure')),
                    'error'
                  );
              }
            }}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  }
});
