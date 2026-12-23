"""
OfficeKit - PDF Password Remover & Security Manager
Removes password protection from encrypted bank statements, salary slips, and PDF documents.
Supports:
- Unlocking with known password (e.g. DOB, PAN, Account No)
- Removing owner/restriction permissions passwords
- Adding encryption/passwords to unprotected PDFs
- 100% offline & local using pikepdf (QPDF)
"""

import io
from typing import Literal, Tuple, Optional
import pikepdf
from pydantic import TypeAdapter, ValidationError
from officekit.engines import engine_work
from officekit.engines.engine_pdf_validation import is_valid_pdf_password

PDF_PROCESSING_ERROR = "The PDF could not be processed. Verify that it is valid and try again."
PDF_PASSWORD_ERROR = "Password must be non-empty and within the supported size limit."
PDF_OUTPUT_LIMIT_ERROR = "The processed PDF exceeds the supported 64 MB output limit."
PERMISSION_NAMES = ("print", "copy", "edit", "annotate")
# A JSON list of permission names; anything else (objects, numbers, NaN, unknown names) fails validation.
_PERMISSION_LIST = TypeAdapter(list[Literal[PERMISSION_NAMES]])


class PdfOutputLimitError(RuntimeError):
    """Raised before a PDF encoder writes beyond the bounded response budget."""


class ProtectRulesError(ValueError):
    """The passwords or permissions do not fit the protect mode (stable code ``password_rules``)."""


class ProtectPasswordError(ValueError):
    """The password to open is empty or over the supported size (fixed copy ``PDF_PASSWORD_ERROR``)."""


class BoundedPdfBuffer(io.BytesIO):
    def __init__(self, max_bytes: int):
        super().__init__()
        self.max_bytes = max_bytes

    def write(self, data):
        engine_work.check()
        if self.tell() + len(data) > self.max_bytes:
            raise PdfOutputLimitError()
        return super().write(data)


def save_pdf(pdf, output, step: str = "Writing the new PDF", **options) -> None:
    """``Pdf.save`` that reports qpdf's percentage and stops on Cancel."""
    pdf.save(output, progress=engine_work.saving(step), **options)


class PdfSecurityEngine:
    MAX_OUTPUT_BYTES = 64 * 1024 * 1024

    @staticmethod
    def remove_password(pdf_bytes: bytes, password: str = "") -> Tuple[bytes, bool, str]:
        """
        Unlocks and decrypts a password-protected PDF.
        Returns: (unlocked_pdf_bytes, success, message)
        """
        if not is_valid_pdf_password(password, require_non_empty=False):
            return b"", False, PDF_PASSWORD_ERROR
        try:
            # Attempt to open with provided password (or empty string for restriction-only passwords)
            with pikepdf.open(io.BytesIO(pdf_bytes), password=password) as pdf:
                out = BoundedPdfBuffer(PdfSecurityEngine.MAX_OUTPUT_BYTES)
                save_pdf(pdf, out, "Removing the password")
                return out.getvalue(), True, "PDF successfully unlocked and password removed."
        except pikepdf.PasswordError:
            return b"", False, "Incorrect password. Please enter the valid password provided by your bank or institution."
        except PdfOutputLimitError:
            return b"", False, PDF_OUTPUT_LIMIT_ERROR
        except Exception:
            return b"", False, PDF_PROCESSING_ERROR

    @staticmethod
    def password_state(pdf_bytes: bytes) -> dict:
        """Reports whether a PDF needs a password to open, without trying any password but the empty one.

        Returns {"encrypted": bool, "password_required": bool}. Raises ValueError when the bytes are not a
        readable PDF. Nothing is decrypted or written.
        """
        if not isinstance(pdf_bytes, bytes) or not pdf_bytes:
            raise ValueError("PDF input must be non-empty bytes")
        try:
            with pikepdf.open(io.BytesIO(pdf_bytes), password="") as pdf:
                return {"encrypted": bool(pdf.is_encrypted), "password_required": False}
        except pikepdf.PasswordError:
            return {"encrypted": True, "password_required": True}
        except Exception as error:
            raise ValueError("The PDF could not be read.") from error

    PERMISSION_NAMES = PERMISSION_NAMES

    @staticmethod
    def parse_permissions(raw: Optional[str]) -> frozenset:
        """The allowed actions from a JSON list of distinct print|copy|edit|annotate. Absent means none.

        Raises ProtectRulesError for anything else.
        """
        if raw is None:
            return frozenset()
        try:
            values = _PERMISSION_LIST.validate_json(raw, strict=True)
        except ValidationError:
            raise ProtectRulesError("Permissions must be a list of distinct known actions.") from None
        if len(set(values)) != len(values):
            raise ProtectRulesError("Permissions must be a list of distinct known actions.")
        return frozenset(values)

    @staticmethod
    def protect_credentials(mode: str, password: Optional[str], owner_password: Optional[str],
                            permissions: Optional[str]) -> Tuple[str, Optional[str], Optional[frozenset]]:
        """Check the protect mode's password and permission rules. Returns (user, owner, allowed actions).

        ``open`` needs ``password`` only (allowed actions None keeps every permission); ``restrict`` needs
        ``owner_password`` and no ``password``; ``both`` needs two different passwords. Raises ProtectRulesError,
        or ProtectPasswordError for an invalid password to open in ``open`` mode.
        """
        if mode == "open":
            if owner_password is not None or permissions is not None or not password:
                raise ProtectRulesError("Open mode takes only a password.")
            if not is_valid_pdf_password(password, require_non_empty=True):
                raise ProtectPasswordError(PDF_PASSWORD_ERROR)
            return password, None, None
        if mode not in ("restrict", "both"):
            raise ProtectRulesError("Unknown protect mode.")
        if not owner_password or (mode == "restrict" and password is not None) or (mode == "both" and not password):
            raise ProtectRulesError("The passwords do not fit the mode.")
        if mode == "both" and password == owner_password:
            raise ProtectRulesError("The two passwords must differ.")
        for value in (password, owner_password):
            if value is not None and not is_valid_pdf_password(value, require_non_empty=True):
                raise ProtectRulesError("A password is outside the supported size.")
        return (password or ""), owner_password, PdfSecurityEngine.parse_permissions(permissions)

    @staticmethod
    def permissions_for(allow) -> "pikepdf.Permissions":
        """Map the allowed actions (print, copy, edit, annotate) to PDF permission bits. Accessibility stays on."""
        allowed = frozenset(allow)
        if not allowed <= frozenset(PdfSecurityEngine.PERMISSION_NAMES):
            raise ValueError("Unknown permission.")
        return pikepdf.Permissions(
            accessibility=True,
            extract="copy" in allowed,
            modify_annotation="annotate" in allowed,
            modify_form="annotate" in allowed,
            modify_assembly="edit" in allowed,
            modify_other="edit" in allowed,
            print_lowres="print" in allowed,
            print_highres="print" in allowed,
        )

    @staticmethod
    def protect_pdf(pdf_bytes: bytes, user_password: str, owner_password: Optional[str] = None,
                    allow=None) -> Tuple[bytes, bool, str]:
        """Adds AES-256 password encryption to any PDF file.

        An empty ``user_password`` with an ``owner_password`` is a restrict-only file: it opens without a password
        and ``allow`` (print, copy, edit, annotate) sets what readers may do. ``allow`` None keeps every permission.
        """
        restrict_only = user_password == "" and bool(owner_password)
        if not restrict_only and not is_valid_pdf_password(user_password, require_non_empty=True):
            return b"", False, PDF_PASSWORD_ERROR
        if owner_password is not None and not is_valid_pdf_password(owner_password, require_non_empty=False):
            return b"", False, PDF_PASSWORD_ERROR
        try:
            permissions = pikepdf.Permissions() if allow is None else PdfSecurityEngine.permissions_for(allow)
        except ValueError:
            return b"", False, PDF_PASSWORD_ERROR
        try:
            with pikepdf.open(io.BytesIO(pdf_bytes)) as pdf:
                out = BoundedPdfBuffer(PdfSecurityEngine.MAX_OUTPUT_BYTES)
                encryption = pikepdf.Encryption(
                    user=user_password,
                    owner=owner_password or user_password,
                    R=6,  # AES-256 bit encryption
                    allow=permissions,
                )
                save_pdf(pdf, out, "Adding the password", encryption=encryption)
                return out.getvalue(), True, "PDF successfully password protected."
        except PdfOutputLimitError:
            return b"", False, PDF_OUTPUT_LIMIT_ERROR
        except Exception:
            return b"", False, PDF_PROCESSING_ERROR

    @staticmethod
    def merge_pdfs(pdf_list: list[bytes]) -> Tuple[bytes, bool, str]:
        """Merges multiple PDF byte arrays into a single PDF document."""
        try:
            merged = pikepdf.new()
            for b in pdf_list:
                with pikepdf.open(io.BytesIO(b)) as src:
                    merged.pages.extend(src.pages)
            out = BoundedPdfBuffer(PdfSecurityEngine.MAX_OUTPUT_BYTES)
            merged.save(out)
            return out.getvalue(), True, "PDFs merged successfully."
        except PdfOutputLimitError:
            return b"", False, PDF_OUTPUT_LIMIT_ERROR
        except Exception:
            return b"", False, PDF_PROCESSING_ERROR

    @staticmethod
    def split_pdf(pdf_bytes: bytes) -> Tuple[list[bytes], bool, str]:
        """Splits a multi-page PDF into single page PDF byte arrays."""
        try:
            pages_output = []
            total_output_bytes = 0
            with pikepdf.open(io.BytesIO(pdf_bytes)) as src:
                for p in src.pages:
                    single = pikepdf.new()
                    single.pages.append(p)
                    out = BoundedPdfBuffer(PdfSecurityEngine.MAX_OUTPUT_BYTES - total_output_bytes)
                    single.save(out)
                    page_bytes = out.getvalue()
                    total_output_bytes += len(page_bytes)
                    pages_output.append(page_bytes)
            return pages_output, True, f"Successfully split into {len(pages_output)} pages."
        except PdfOutputLimitError:
            return [], False, PDF_OUTPUT_LIMIT_ERROR
        except Exception:
            return [], False, PDF_PROCESSING_ERROR
