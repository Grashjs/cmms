import { RootStackScreenProps } from '../../types';
import { View } from '../../components/Themed';
import Form from '../../components/form';
import * as Yup from 'yup';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  IField,
  getCustomFieldsIFields,
  getCustomFieldsRequiredShape,
  getCustomFieldsValues
} from '../../models/form';
import { useContext, useEffect, useRef, useState } from 'react';
import isEqual from 'lodash/isEqual';
import { CompanySettingsContext } from '../../contexts/CompanySettingsContext';
import { formatWorkOrderCompletion, getImageAndFiles, handleFileUpload } from '../../utils/overall';
import { useDispatch, useSelector } from '../../store';
import {
  editWorkOrder,
  workOrderAttachmentChanges
} from '../../slices/workOrder';
import { CustomSnackBarContext } from '../../contexts/CustomSnackBarContext';
import {
  formatLocalWorkOrderValues,
  formatWorkOrderValues,
  getLocalWorkOrderForm,
  getWorkOrderCompletionValues,
  getWorkOrderFields
} from '../../utils/fields';
import { formatCustomFields } from '../../utils/formatters';
import { getWOBaseValues } from '../../utils/woBase';
import { patchTasks } from '../../slices/task';
import { getCustomFields } from '../../slices/customField';
import { CustomFieldEntityType } from '../../models/customField';
import { useOffline } from '../../offline/OfflineProvider';
import {
  useOfflineWorkOrder,
  useWorkOrderCreationOptions,
  useWorkOrderCreations
} from '../../offline/hooks';
import { OfflineAttachmentEditor } from '../../offline/components/OfflineAttachmentEditor';
import { OfflineStatus } from '../../offline/components/OfflineWorkPanel';
import { Text } from 'react-native-paper';
import useAuth from '../../hooks/useAuth';
import { PermissionEntity } from '../../models/role';
import { PlanFeature } from '../../models/subscriptionPlan';
import { canEditWorkOrderCreation, OfflineError } from '../../offline/types';
import type { WorkOrderCreationInput } from '../../offline/types';
import useUnsavedChanges from '../../hooks/useUnsavedChanges';
import { assertSessionGeneration, sessionGeneration } from '../../offline/sessionBridge';

export default function EditWorkOrderScreen({
  navigation,
  route
}: RootStackScreenProps<'EditWorkOrder'>) {
  const { t } = useTranslation();
  const { workOrder, tasks } = route.params;
  const generation = useRef(sessionGeneration()).current;
  const savedTasks = useRef<string | null>(null);
  const uploadedFiles = useRef<{
    selection: string;
    result: Awaited<ReturnType<typeof handleFileUpload>>;
  } | null>(null);
  const offline = useOffline();
  const isLocal = workOrder.id < 0;
  const prepared = useOfflineWorkOrder(workOrder.id);
  const localCreation = useWorkOrderCreations(isLocal).find(
    ({ localId }) => localId === workOrder.id
  );
  const options = useWorkOrderCreationOptions(isLocal && !offline.networkAvailable);
  const isPrepared =
    offline.enabled &&
    offline.prepared.some((item) => item.id === workOrder.id);
  const { hasCreatePermission, hasFeature } = useAuth();
  const attachmentsEditable =
    !!prepared?.canEdit &&
    hasCreatePermission(PermissionEntity.FILES) &&
    hasFeature(PlanFeature.FILE);
  const connectedAvailable = !offline.enabled || offline.networkAvailable;
  const { uploadFiles, getWOFieldsAndShapes } = useContext(
    CompanySettingsContext
  );
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const dispatch = useDispatch();
  const { customFields } = useSelector((state) => state.customFields);
  const creationFields = isLocal && !connectedAvailable
    ? options?.customFields ?? []
    : customFields;
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  useUnsavedChanges(navigation, dirty && isLocal);
  useEffect(() => {
    if (saved && !dirty && generation === sessionGeneration())
      navigation.goBack();
  }, [saved, dirty, generation, navigation]);

  const defaultShape: { [key: string]: any } = {
    title: Yup.string().required(t('required_wo_title')),
    ...getCustomFieldsRequiredShape(
      creationFields,
      CustomFieldEntityType.WORK_ORDER,
      t
    )
  };

  const getFieldsAndShapes = (): [Array<IField>, { [key: string]: any }] => {
    const fields = [
      ...getWorkOrderFields(t),
      ...getCustomFieldsIFields(creationFields, CustomFieldEntityType.WORK_ORDER)
    ];
    return getWOFieldsAndShapes(fields, defaultShape, isLocal);
  };
  const [fields, shape] = getFieldsAndShapes();
  const localForm = isLocal
    ? getLocalWorkOrderForm(
        fields.filter(({ name }) => name !== 'tasks'),
        shape,
        t('required_field'),
        connectedAvailable,
        { assets: options?.assets ?? [], message: t('select_asset_location') }
      )
    : undefined;
  const missingOnlineFields = localForm?.hiddenFields.filter(({ name, required }) => {
    const value = localCreation?.input.completion?.[name as keyof WorkOrderCreationInput['completion']];
    return required && (Array.isArray(value) ? !value.length : !value);
  }) ?? [];
  const readOnly = isLocal
    ? !offline.writable ||
      (!connectedAvailable && !options) ||
      !canEditWorkOrderCreation(localCreation) ||
      !!missingOnlineFields.length
    : !connectedAvailable;
  const initialValues = {
    ...workOrder,
    tasks,
    ...getWOBaseValues(t, workOrder),
    ...getCustomFieldsValues(workOrder),
    ...getWorkOrderCompletionValues(localCreation?.input.completion),
    ...(localCreation?.input.assetId && !workOrder.asset && {
      asset: { label: '#' + localCreation.input.assetId, value: localCreation.input.assetId }
    }),
    ...(localCreation?.input.locationId && !workOrder.location && {
      location: { label: '#' + localCreation.input.locationId, value: localCreation.input.locationId }
    })
  };
  if ((isPrepared || isLocal) && (!offline.readable || !prepared?.available))
    return (
      <View>
        <OfflineStatus />
        <Text>{t('offline_unavailable')}</Text>
      </View>
    );
  return (
    <View style={styles.container}>
      {!isLocal && !connectedAvailable && (
        <Text>{t('offline_other_fields_read_only')}</Text>
      )}
      {isLocal && readOnly && (
        <Text>
          {t(missingOnlineFields.length ? 'offline_connected_required' : 'offline_work_to_review')}
          {!!missingOnlineFields.length &&
            '\n' + missingOnlineFields.map(({ label }) => label).join(', ')}
        </Text>
      )}
      <Form
        fields={localForm?.fields ?? fields}
        validation={localForm?.validation ?? Yup.object().shape(shape)}
        navigation={navigation}
        preserveFileIds
        offlineWorkOrderCreation={isLocal ? (connectedAvailable ? 'connected' : 'local') : undefined}
        submitText={isPrepared && !isLocal ? 'offline_save_other_changes' : 'save'}
        readOnly={readOnly}
        submitDisabled={readOnly}
        fieldOverrides={
          isPrepared && !isLocal
            ? {
                image: (
                  <OfflineAttachmentEditor
                    workOrderId={workOrder.id}
                    image
                    title={t('image')}
                    files={
                      prepared.workOrder.image ? [prepared.workOrder.image] : []
                    }
                    showSubmit={!fields.some((field) => field.name === 'files')}
                    editable={attachmentsEditable}
                    onRemoveServer={
                      prepared.canEdit
                        ? (fileId) =>
                            offline.removeServerAttachment(
                              workOrder.id,
                              fileId,
                              true
                            )
                        : undefined
                    }
                  />
                ),
                files: (
                  <OfflineAttachmentEditor
                    workOrderId={workOrder.id}
                    title={t('files')}
                    files={prepared.workOrder.files}
                    editable={attachmentsEditable}
                    onRemoveServer={
                      prepared.canEdit
                        ? (fileId) =>
                            offline.removeServerAttachment(
                              workOrder.id,
                              fileId,
                              false
                            )
                        : undefined
                    }
                  />
                )
              }
            : undefined
        }
        values={initialValues}
        onChange={isLocal ? () => setDirty(true) : undefined}
        onSubmit={async (values) => {
          let formattedValues = formatWorkOrderValues(values);
          formattedValues = formatCustomFields(formattedValues);
          let refreshPending = false;
          try {
            assertSessionGeneration(generation);
            if (isLocal) {
              if (readOnly) return;
              if (!connectedAvailable && localForm.hiddenFields.some(
                ({ name }) => !isEqual(values[name], initialValues[name])
              )) {
                showSnackBar(t('offline_connected_required'), 'info');
                return;
              }
              const input = {
                ...localCreation.input,
                ...formatLocalWorkOrderValues(formattedValues)
              };
              if (connectedAvailable)
                input.completion = await formatWorkOrderCompletion(values, uploadFiles, generation);
              await offline.commitWorkOrderCreation(input, localCreation.id);
              assertSessionGeneration(generation);
              setDirty(false);
              showSnackBar(t('offline_queued'), 'success');
              setSaved(true);
              return;
            }
            if (!connectedAvailable)
              throw new OfflineError('NETWORK_UNAVAILABLE');
            const taskBases = formattedValues.tasks.map((task) => ({
              ...task.taskBase,
              options: task.taskBase.options.map((option) => option.label)
            }));
            const taskSelection = JSON.stringify(taskBases);
            if (isPrepared) {
              delete formattedValues.image;
              delete formattedValues.files;
            } else {
              const filesToUpload = {
                files: formattedValues.files.filter((file) => !file.id),
                image: formattedValues.image
              };
              const selection = JSON.stringify(filesToUpload);
              if (uploadedFiles.current?.selection !== selection) {
                const result = await handleFileUpload(filesToUpload, uploadFiles);
                assertSessionGeneration(generation);
                uploadedFiles.current = { selection, result };
              }
              const imageAndFiles = uploadedFiles.current.result;
              formattedValues = workOrderAttachmentChanges(
                {
                  ...formattedValues,
                  image: imageAndFiles.image,
                  files: [
                    ...formattedValues.files
                      .filter((file) => file.id)
                      .map((file) => ({ id: file.id })),
                    ...imageAndFiles.files
                  ]
                },
                workOrder
              );
            }
            if (taskBases.length && taskSelection !== savedTasks.current) {
              const result = await dispatch(patchTasks(workOrder.id, taskBases));
              assertSessionGeneration(generation);
              savedTasks.current = taskSelection;
              refreshPending = !!result?.localUpdateError;
            }
            const result = await dispatch(editWorkOrder(workOrder.id, formattedValues));
            assertSessionGeneration(generation);
            refreshPending ||= !!result?.localUpdateError;
            showSnackBar(
              t(refreshPending ? 'offline_refresh_pending' : 'changes_saved_success'),
              refreshPending ? 'error' : 'success'
            );
            navigation.goBack();
          } catch (err) {
            if (generation !== sessionGeneration()) return;
            if (isLocal) {
              offline.reportError(err);
              return;
            }
            const message = t('wo_update_failure');
            showSnackBar(
              savedTasks.current !== null
                ? `${t('tasks')} — ${t('changes_saved_success')}. ${message}`
                : message,
              'error'
            );
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  }
});
