"""Domain-specific exceptions for aquaculture control and simulation."""


class AquaDomainError(Exception):
    """Base exception for all aquaculture domain errors."""


class PondNotFoundError(AquaDomainError):
    """Raised when a referenced pond ID does not exist."""


class AeratorNotFoundError(AquaDomainError):
    """Raised when a referenced aerator ID does not exist in a pond."""


class InvalidPresetError(AquaDomainError):
    """Raised when an unsupported species or growth stage preset is requested."""


class InvalidOperationError(AquaDomainError):
    """Raised when an operation violates input or control constraints."""
