import { Task, TaskOption, TaskType } from '../models/tasks';
import { View } from './Themed';
import {
  Button,
  HelperText,
  IconButton,
  Text,
  TextInput,
  useTheme
} from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import useAuth from '../hooks/useAuth';
import debounce from 'lodash.debounce';
import { SheetManager } from 'react-native-actions-sheet';
import { PermissionEntity } from '../models/role';
import { PlanFeature } from '../models/subscriptionPlan';
import { Image, StyleSheet, TouchableOpacity } from 'react-native';
import { getErrorMessage } from '../utils/api';

interface SingleTaskProps {
  task: Task;
  preview?: boolean;
  handleChange?: (value: string | number, id: number) => void;
  handleSaveReading?: (value: number, id: number) => Promise<void>;
  handleSaveNotes?: (value: string, id: number) => Promise<void>;
  handleNoteChange?: (value: string, id: number) => void;
  handleSelectImages?: (id: number) => void;
  handleZoomImage?: (images: string[], image: string) => void;
  toggleNotes?: (id: number) => void;
  notes?: Map<number, boolean>;
}

export default function SingleTask({
  task,
  handleChange,
  handleSaveReading,
  handleNoteChange,
  handleSaveNotes,
  preview,
  toggleNotes,
  notes,
  handleSelectImages,
  handleZoomImage
}: SingleTaskProps) {
  const theme = useTheme();
  const { t }: { t: any } = useTranslation();
  const [savingNotes, setSavingNotes] = useState<boolean>(false);
  const [readingDraft, setReadingDraft] = useState<string>();
  const [readingError, setReadingError] = useState('');
  const [savingReading, setSavingReading] = useState(false);
  const { user, hasCreatePermission, hasFeature } = useAuth();
  const [inputValue, setInputValue] = useState<string>(task.value?.toString() || '');
  const readingInput = readingDraft ?? task.value?.toString() ?? '';
  const decimal = readingInput.trim().replace(',', '.');
  const readingValue = Number(decimal);
  const validReading =
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal) &&
    Number.isFinite(readingValue);
  const readingDisabled =
    preview || (task.taskBase.user && task.taskBase.user.id !== user.id);

  const saveReading = async () => {
    setSavingReading(true);
    setReadingError('');
    try {
      await handleSaveReading(readingValue, task.id);
      setReadingDraft(undefined);
    } catch (error) {
      setReadingError(getErrorMessage(error, t('task_update_failure')));
    } finally {
      setSavingReading(false);
    }
  };

  const changeHandler = (newValue: string) => {
    if (!preview) {
      let formattedValue = newValue;
      if (task.taskBase.taskType === 'NUMBER') {
        formattedValue = newValue?.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1') ?? '';
        setInputValue(formattedValue);
      } else setInputValue(formattedValue);
      if (formattedValue !== '') handleChange(formattedValue, task.id);
    }
  };

  const debouncedChangeHandler = useMemo(
    () => debounce(changeHandler, 1000),
    []
  );
  
  useEffect(() => {
  setInputValue(task.value?.toString() || '');
}, [task.value]);
  
  const onDropdownValueChange = (value) => {
    !preview &&
      !(task.taskBase.user && task.taskBase.user.id !== user.id) &&
      handleChange(value, task.id);
  };

  const subtaskOptions = ['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETE'];
  const inspectionOptions = ['PASS', 'FLAG', 'FAIL'];

  const getOptions = (type: TaskType, options: TaskOption[]) => {
    switch (type) {
      case 'SUBTASK':
        return subtaskOptions.map((status) => ({
          value: status,
          label: t(status)
        }));
      case 'INSPECTION':
        return inspectionOptions.map((option) => ({
          value: option,
          label: t(option)
        }));
      case 'MULTIPLE':
        return options
          .map((option) => option.label)
          .map((option) => {
            return {
              label: option,
              value: option
            };
          });
      default:
        break;
    }
  };
  return (
    <View style={{ marginBottom: 10 }}>
      <View
        style={{
          display: 'flex',
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}
      >
        <Text variant="titleMedium" style={{ width: '70%' }}>
          {task.taskBase.label || `<${t('enter_task_name')}>`}
        </Text>
        <View style={{ display: 'flex', flexDirection: 'row' }}>
          <IconButton
            iconColor={theme.colors.primary}
            icon={'image'}
            onPress={() => handleSelectImages(task.id)}
            disabled={
              preview ||
              !(
                hasCreatePermission(PermissionEntity.FILES) &&
                hasFeature(PlanFeature.FILE)
              )
            }
          />
          <IconButton
            iconColor={theme.colors.primary}
            icon={'note-outline'}
            onPress={() => !preview && toggleNotes(task.id)}
          />
        </View>
      </View>
      {['SUBTASK', 'INSPECTION', 'MULTIPLE'].includes(
        task.taskBase.taskType
      ) ? (
        <TouchableOpacity
          onPress={() => {
            SheetManager.show('dropdown-sheet', {
              payload: {
                value: preview
                  ? getOptions(task.taskBase.taskType, task.taskBase.options)[0]
                      .value
                  : task.value,
                items: getOptions(
                  task.taskBase.taskType,
                  task.taskBase.options
                ),
                setValue: onDropdownValueChange
              }
            });
          }}
        >
          <View pointerEvents="none">
            <TextInput
              editable={false}
              value={
                getOptions(task.taskBase.taskType, task.taskBase.options).find(
                  (o) =>
                    o.value ===
                    (preview
                      ? getOptions(
                          task.taskBase.taskType,
                          task.taskBase.options
                        )[0].value
                      : task.value)
                )?.label
              }
              mode="outlined"
              right={<TextInput.Icon icon="menu-down" />}
            />
          </View>
        </TouchableOpacity>
      ) : task.taskBase.taskType === 'METER' ? (
        <View>
          <TextInput
            value={readingInput}
            label={t('reading')}
            mode="outlined"
            keyboardType="decimal-pad"
            disabled={readingDisabled || savingReading}
            error={Boolean(readingError)}
            onChangeText={(value) => {
              setReadingDraft(value);
              setReadingError('');
            }}
          />
          {readingError ? (
            <HelperText type="error">{readingError}</HelperText>
          ) : null}
          {!preview && (
            <Button
              mode="contained"
              style={{ marginTop: 10 }}
              loading={savingReading}
              disabled={readingDisabled || savingReading || !validReading}
              onPress={saveReading}
            >
              {t('save_reading')}
            </Button>
          )}
        </View>
      ) : task.taskBase.taskType === 'NUMBER' ? (
        <TextInput
          defaultValue={task.value?.toString()}
          onChangeText={changeHandler}
          label={t('value')}
          value={inputValue}
          mode={'outlined'}
          keyboardType="decimal-pad"
          disabled={task.taskBase.user && task.taskBase.user.id !== user.id}
        />
      ) : (
        <TextInput
          defaultValue={task.value?.toString()}
          onChangeText={debouncedChangeHandler}
          label={t('value')}
          mode={'outlined'}
          disabled={task.taskBase.user && task.taskBase.user.id !== user.id}
        />
      )}
      {task.taskBase.asset && (
        <View
          style={{
            marginVertical: 10,
            display: 'flex',
            flexDirection: 'row',
            justifyContent: 'space-between'
          }}
        >
          <Text style={{ fontWeight: 'bold' }}>{t('concerned_asset')}</Text>
          <TouchableOpacity>
            <Text style={{ color: theme.colors.primary }}>
              {task.taskBase.asset.name}
            </Text>
          </TouchableOpacity>
        </View>
      )}
      {task.taskBase.user && (
        <View
          style={{
            marginVertical: 10,
            display: 'flex',
            flexDirection: 'row',
            justifyContent: 'space-between'
          }}
        >
          <Text style={{ fontWeight: 'bold' }}>{t('assigned_to')}</Text>
          <TouchableOpacity>
            <Text
              style={{ color: theme.colors.primary }}
            >{`${task.taskBase.user.firstName} ${task.taskBase.user.lastName}`}</Text>
          </TouchableOpacity>
        </View>
      )}
      {notes.get(task.id) && (
        <View>
          <TextInput
            mode={'outlined'}
            multiline
            value={task.notes}
            label={t('notes')}
            onChangeText={(value) =>
              !preview && handleNoteChange(value, task.id)
            }
          />
          <Button
            style={{ marginTop: 10 }}
            mode="contained"
            loading={savingNotes}
            disabled={savingNotes}
            onPress={() => {
              setSavingNotes(true);
              handleSaveNotes(task.notes, task.id).finally(() =>
                setSavingNotes(false)
              );
            }}
          >
            {t('save')}
          </Button>
        </View>
      )}
      {task.images.map((image) => (
        <TouchableOpacity
          key={image.id}
          onPress={() =>
            handleZoomImage(
              task.images.map((img) => img.url),
              image.url
            )
          }
          style={{ marginTop: 10 }}
        >
          <Image
            source={{ uri: image.url }}
            style={{ borderRadius: 5, height: 150 }}
          />
        </TouchableOpacity>
      ))}
    </View>
  );
}
const styles = StyleSheet.create({});
