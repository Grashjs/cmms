import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { useContext, useState } from 'react';
import { View } from './Themed';
import { Text, useTheme } from 'react-native-paper';
import { TouchableOpacity } from 'react-native';
import { CompanySettingsContext } from '../contexts/CompanySettingsContext';
import moment from 'moment-timezone';

export default function CustomDateTimePicker({
  onChange,
  value,
  label,
  mode = 'datetime'
}: {
  onChange: (date: Date) => void;
  value: Date;
  label: string;
  mode?: 'date' | 'datetime';
}) {
  const theme = useTheme();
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
        style={{
          display: 'flex',
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}
      >
        <Text>{label}</Text>
        {value && (
          <Text style={{ color: theme.colors.primary }}>
            {mode === 'date'
              ? getFormattedDate(
                  moment(value).format(moment.HTML5_FMT.DATE),
                  true
                )
              : getFormattedDate(value)}
          </Text>
        )}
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
