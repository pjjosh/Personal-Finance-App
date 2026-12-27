export const frequencyLabels = {
  weekly: 'Weekly', biweekly: 'Every two weeks', semimonthly: 'Twice a month',
  monthly: 'Monthly', quarterly: 'Quarterly', annual: 'Annually',
};

export type Frequency = keyof typeof frequencyLabels;
export const frequencies = Object.entries(frequencyLabels).map(([value, label]) => ({ value, label }));
export const flowNames = { expense: 'Payment', income: 'Income', transfer: 'Transfer' };
export const statusNames = { candidate: 'Needs review', confirmed: 'Confirmed', dismissed: 'Dismissed' };
export type Status = keyof typeof statusNames;

export type RecurringItem = {
  id: string;
  name: string;
  flow: keyof typeof flowNames;
  account: string;
  amount: string;
  currency: string;
  frequency: Frequency;
};

export type Forecast = RecurringItem & { due: string; pending: boolean };
export type Stream = RecurringItem & {
  updated_at: string;
  status: Status;
  name_override: string | null;
  detected_name: string;
  frequency_override: Frequency | null;
  detected_frequency: Frequency | null;
  occurrence_count: number;
  last_observed_date: string | null;
  next_expected_date: string | null;
  today: string;
};

export function estimate(stream: Stream) {
  if (!stream.next_expected_date) return 'No current matches';
  return stream.next_expected_date < stream.today
    ? 'Expected ' + stream.next_expected_date + ' · Check activity'
    : 'Estimated ' + stream.next_expected_date;
}
