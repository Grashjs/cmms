package com.grash.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.databind.JsonNode;
import com.grash.model.enums.Language;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import com.grash.validation.ValidPassword;
import jakarta.validation.constraints.AssertFalse;
import jakarta.validation.constraints.NotNull;

@Data
@NoArgsConstructor
@Builder
@AllArgsConstructor
public class UserSignupRequest {

    @NotNull
    private String email;
    @NotNull
    @ValidPassword
    private String password;

    @Schema(description = "Single-use token required to join an existing company")
    @lombok.ToString.Exclude
    private String invitationToken;

    @NotNull
    private String firstName;

    @NotNull
    private String lastName;

    @NotNull
    private String phone;

    private String companyName;

    private int employeesCount;

    private Language language;
    @Schema(hidden = true)
    private String subscriptionPlanId;
    @Schema(hidden = true)
    private Boolean demo;

    @Schema(hidden = true)
    private UtmParams utmParams;

    @JsonIgnore
    private Boolean skipMailSending;

    private String timeZone;

    @JsonIgnore
    @Schema(hidden = true)
    @lombok.Setter(lombok.AccessLevel.NONE)
    @AssertFalse(message = "Company and role must be determined by the invitation token. Request a new invitation.")
    private boolean legacyMembershipFieldsPresent;

    @JsonAnySetter
    private void readUnknownField(String name, JsonNode value) {
        // An old invitation request must not be treated as new-company registration.
        if (("role".equals(name) || "companyId".equals(name)) && value != null && !value.isNull()) {
            legacyMembershipFieldsPresent = true;
        }
    }
}

