import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { useContext, useState } from 'react';
import { View } from './Themed';
import { IconButton, Text, useTheme } from 'react-native-paper';
import { TouchableOpacity, View as RNView } from 'react-native';
import { useTranslation } from 'react-i18next';
import { CompanySettingsContext } from '../contexts/CompanySettingsContext';
import moment from 'moment-timezone';

export default function CustomDateTimePicker({
  onChange,
  value,
  label,
  mode = 'datetime',
  error = false,
  showEmptyIcon = false
}: {
  onChange: (date: Date) => void;
  value: Date | null;
  label: string;
  mode?: 'date' | 'datetime';
  error?: boolean;
  showEmptyIcon?: boolean;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  const { getFormattedDate } = useContext(CompanySettingsContext);
  const [isDatePickerVisible, setDatePickerVisibility] = useState(false);
  const showDatePicker = () => {
    setDatePickerVisibility(true);
  };
  const hideDatePicker = () => {
    setDatePickerVisibility(false);
  };

  return (
    <View>
      <TouchableOpacity
        onPress={showDatePicker}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={{
          display: 'flex',
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}
      >
        <Text>{label}</Text>
        <RNView style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text
            style={{
              color: value
                ? theme.colors.primary
                : error
                ? theme.colors.error
                : theme.colors.onSurfaceVariant
            }}
          >
            {!value
              ? t('select_date')
              : mode === 'date'
              ? getFormattedDate(
                  moment(value).format(moment.HTML5_FMT.DATE),
                  true
                )
              : getFormattedDate(value)}
          </Text>
          <IconButton
            icon={
              value ? 'calendar-edit' : showEmptyIcon ? 'calendar-clock' : 'calendar-plus'
            }
            iconColor={error ? theme.colors.error : theme.colors.primary}
            onPress={showDatePicker}
            accessibilityLabel={label}
          />
        </RNView>
      </TouchableOpacity>
      <DateTimePickerModal
        isVisible={isDatePickerVisible}
        mode={mode}
        onConfirm={(newValue) => {
          onChange(newValue);
          hideDatePicker();
        }}
        date={value ?? new Date()}
        onCancel={hideDatePicker}
      />
    </View>
  );
}
