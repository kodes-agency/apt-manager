// The guidebook editor's words for the stored codes (the admin is in English).
import type {
  EditableBlockType,
  GuideCategory,
  GuideStatus,
  GuideVisibility,
} from '#/modules/guides'

export const CATEGORY_NAMES: Readonly<Record<GuideCategory, string>> = {
  building: 'Building',
  entrance: 'Entrance',
  area: 'Area',
  apartment: 'Apartment notes',
  check_out: 'Check-out',
}

export const VISIBILITY_NAMES: Readonly<Record<GuideVisibility, string>> = {
  before_check_in: 'Before check-in',
  after_check_in: 'After check-in',
}

export const VISIBILITY_HINTS: Readonly<Record<GuideVisibility, string>> = {
  before_check_in: 'From the first visit: directions, the area.',
  after_check_in:
    'Once the guest has checked in (or you released access): Wi-Fi, apartment notes, check-out.',
}

export const STATUS_NAMES: Readonly<Record<GuideStatus, string>> = {
  draft: 'Draft',
  published: 'Published',
}

export const BLOCK_TYPE_NAMES: Readonly<
  Record<EditableBlockType | 'video', string>
> = {
  text: 'Text',
  photo: 'Photo',
  steps: 'Steps',
  checklist: 'Checklist',
  info_card: 'Info card with a copy button',
  link_button: 'Link button',
  video: 'Video',
  arrival: 'Arrival details',
  door: 'Find the door',
}

export const EDITABLE_TYPES: readonly EditableBlockType[] = [
  'text',
  'photo',
  'steps',
  'checklist',
  'info_card',
  'link_button',
  'arrival',
  'door',
]

export const options = <T extends string>(
  labels: Readonly<Record<T, string>>,
  order: readonly T[],
) => order.map((value) => ({ value, label: labels[value] }))
