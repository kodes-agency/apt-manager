// Region is a single DNS label on the standard AWS partition. Never accept a hostname or endpoint override.
export const AWS_REGION_FORMAT = /^[a-z]{2}-[a-z]+-[1-9][0-9]?$/
