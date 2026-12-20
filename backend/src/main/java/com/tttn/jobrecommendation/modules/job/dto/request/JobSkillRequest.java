package com.tttn.jobrecommendation.modules.job.dto.request;

import com.tttn.jobrecommendation.common.enums.SkillImportance;
import com.tttn.jobrecommendation.common.enums.SkillLevel;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class JobSkillRequest {

    @Positive
    private Long skillId;

    @Size(max = 150)
    private String skillName;

    private SkillImportance importance;

    private SkillLevel minLevel;
}
