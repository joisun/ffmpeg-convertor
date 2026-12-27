import * as React from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { OUTPUT_FORMATS, OUTPUT_PROFILES } from "@/lib/utils";

interface FileTypeSelectorProps
  extends Omit<React.ComponentPropsWithoutRef<typeof SelectTrigger>, "value"> {
  onValueChange: (value: string) => void;
  value: string;
}

const FileTypeSelector = React.forwardRef<
  React.ElementRef<typeof SelectTrigger>,
  FileTypeSelectorProps
>(({ value, onValueChange, ...triggerProps }, ref) => (
  <Select value={value} onValueChange={onValueChange}>
    <SelectTrigger ref={ref} {...triggerProps}>
      <SelectValue placeholder="" />
    </SelectTrigger>
    <SelectContent>
      {OUTPUT_FORMATS.map((format) => (
        <SelectItem key={format} value={format}>
          {OUTPUT_PROFILES[format].label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
));
FileTypeSelector.displayName = "FileTypeSelector";

export default FileTypeSelector;
