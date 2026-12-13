import { View } from '../../components/Themed';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { IField, IHash } from '../../models/form';
import * as Yup from 'yup';
import Form from '../../components/form';
import { formatSelect } from '../../utils/formatters';
import { RootStackScreenProps } from '../../types';
import { useDispatch } from '../../store';
import { createLabor } from '../../slices/labor';
import { getErrorMessage } from '../../utils/api';
import { useContext, useEffect, useRef, useState } from 'react';
import { CustomSnackBarContext } from '../../contexts/CustomSnackBarContext';
import { useOffline } from '../../offline/OfflineProvider';
import { useOfflineTime } from '../../offline/useOfflineTime';
import { useWorkOrderId } from '../../offline/hooks';
import type { ManualTimeDraft } from '../../offline/types';
import {
  assertSessionGeneration,
  sessionGeneration
} from '../../offline/sessionBridge';

export default function CreateAdditionalTime({
  navigation,
  route
}: RootStackScreenProps<'AddAdditionalTime'>) {
  const offline = useOffline();
  const workOrderId = useWorkOrderId(route.params.workOrderId);
  const prepared =
    offline.enabled && offline.prepared.some((item) => item.id === workOrderId);
  const time = useOfflineTime(workOrderId, prepared);
  if (prepared && !route.params.connectedOnly) {
    if (!time.view?.available) return <View />;
    return (
      <PersonalTimeForm
        key={`${offline.repository?.contextKey}:${workOrderId}`}
        workOrderId={workOrderId}
        initialDraft={time.view.manualDraft}
        allowed={time.view.permissions.createManualTime}
        navigation={navigation}
      />
    );
  }
  if (workOrderId < 0) return <View />;
  return <ConnectedTimeForm navigation={navigation} route={route} />;
}

function timeFields(t: TFunction, showEmptyDateIcon = false) {
  const includeTime: IField = {
    name: 'includeToTotalTime',
    type: 'switch',
    label: t('include_time'),
    helperText: t('include_time_description')
  };
  const startedAt: IField = {
    name: 'startedAt',
    type: 'date',
    label: t('work_started_at'),
    showEmptyDateIcon
  };
  const duration: IField[] = [
    { name: 'duration', type: 'titleGroupField', label: t('duration') },
    {
      name: 'hours',
      type: 'number',
      label: t('hours'),
      midWidth: true,
      required: true
    },
    {
      name: 'minutes',
      type: 'number',
      label: t('minutes'),
      midWidth: true,
      required: true
    }
  ];
  return { includeTime, startedAt, duration };
}

function ConnectedTimeForm({
  navigation,
  route
}: RootStackScreenProps<'AddAdditionalTime'>) {
  const offline = useOffline();
  const connected = !offline.enabled || offline.networkAvailable;
  const { t } = useTranslation();
  const { showSnackBar } = useContext(CustomSnackBarContext);
  const dispatch = useDispatch();
  const inputRevision = useRef(0);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    []
  );
  const { includeTime, startedAt, duration } = timeFields(t);
  const fields: Array<IField> = [
    {
      name: 'assignedTo',
      type: 'select',
      label: t('assigned_to'),
      type2: 'user',
      midWidth: true
    },
    {
      name: 'hourlyRate',
      type: 'number',
      label: t('hourly_rate'),
      midWidth: true
    },
    includeTime,
    startedAt,
    {
      name: 'timeCategory',
      type: 'select',
      label: t('category'),
      type2: 'category',
      category: 'time-categories'
    },
    ...duration
  ];
  const shape = {
    hours: Yup.number().required(t('required_hours')),
    minutes: Yup.number().required(t('required_minutes')),
    startedAt: Yup.date().required(t('required_field'))
  };
  return (
    <View style={{ flex: 1 }}>
      <Form
        readOnly={!connected}
        submitDisabled={!connected}
        fields={fields}
        navigation={navigation}
        validation={Yup.object().shape(shape)}
        submitText={t('add')}
        values={{ includeToTotalTime: true }}
        onChange={() => {
          inputRevision.current += 1;
        }}
        onSubmit={async (values) => {
          const submittedRevision = inputRevision.current;
          const formattedValues = { ...values };
          formattedValues.assignedTo = formatSelect(formattedValues.assignedTo);
          formattedValues.timeCategory = formatSelect(
            formattedValues.timeCategory
          );
          formattedValues.duration = values.hours * 3600 + values.minutes * 60;
          if (!connected) return;
          const generation = sessionGeneration();
          try {
            const result = await dispatch(
              createLabor(route.params.workOrderId, formattedValues)
            );
            assertSessionGeneration(generation);
            if (!mounted.current) return;
            if (result?.localUpdateError)
              showSnackBar(t('offline_time_saved_refresh_pending'), 'error');
            if (inputRevision.current === submittedRevision)
              navigation.goBack();
          } catch (error) {
            if (mounted.current && generation === sessionGeneration())
              showSnackBar(getErrorMessage(error), 'error');
          }
        }}
      />
    </View>
  );
}

/** The personal form creates an operation only after the user saves it. */
function PersonalTimeForm({
  workOrderId,
  initialDraft,
  allowed,
  navigation
}: {
  workOrderId: number;
  initialDraft: ManualTimeDraft | null;
  allowed: boolean;
  navigation: RootStackScreenProps<'AddAdditionalTime'>['navigation'];
}) {
  const offline = useOffline();
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const draft = useRef(initialDraft).current;
  const generation = useRef(sessionGeneration());
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    []
  );
  const editable = allowed && offline.writable && !busy;
  const submit = async (values: IHash<any>) => {
    if (!editable || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      assertSessionGeneration(generation.current);
      await offline.commitManualTime(
        workOrderId,
        {
          startedAt: new Date(values.startedAt).toISOString(),
          hours: String(values.hours),
          minutes: String(values.minutes),
          includeToTotalTime: values.includeToTotalTime
        },
        draft?.revision ?? null
      );
      if (mounted.current && generation.current === sessionGeneration())
        navigation.goBack();
    } catch (failure) {
      if (mounted.current && generation.current === sessionGeneration())
        offline.reportError(failure);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const { includeTime, startedAt, duration } = timeFields(t, true);
  const wholeNumber = Yup.string().matches(/^\d+$/, {
    message: t('offline_time_invalid_range'),
    excludeEmptyString: true
  });
  const validation = Yup.object({
    hours: wholeNumber.required(t('required_hours')),
    minutes: wholeNumber.required(t('required_minutes')).test(
      'positive-duration',
      t('offline_time_invalid_range'),
      (minutes, { parent }) => {
        if (!minutes || !parent.hours) return true;
        const seconds = Number(parent.hours) * 3600 + Number(minutes) * 60;
        return Number.isSafeInteger(seconds) && seconds > 0;
      }
    ),
    startedAt: Yup.date()
      .typeError(t('required_field'))
      .required(t('required_field'))
  });
  return (
    <View style={{ flex: 1 }}>
      <Form
        readOnly={!editable}
        submitDisabled={!editable}
        fields={[includeTime, startedAt, ...duration]}
        navigation={navigation}
        validation={validation}
        submitText={t('offline_time_save')}
        values={{
          startedAt: draft?.startedAt ?? '',
          hours: draft?.hours ?? '',
          minutes: draft?.minutes ?? '',
          includeToTotalTime: draft?.includeToTotalTime ?? true
        }}
        onSubmit={submit}
      />
    </View>
  );
}
