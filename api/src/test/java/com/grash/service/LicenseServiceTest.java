package com.grash.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.grash.dto.license.DecryptedLicenseData;
import com.grash.dto.license.LicenseValidationResponse;
import com.grash.repository.KeygenRequestTrackerRepository;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

import static com.grash.utils.Consts.selfHostedPlans;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

class LicenseServiceTest {
    private final ObjectMapper json = new ObjectMapper();
    private final LicenseService service = new LicenseService(json, mock(KeygenRequestTrackerRepository.class));
    private final Instant now = Instant.now();

    @Test void validatesProfessionalAndBusinessPoliciesFromTheLicenseKeyResponse() throws Exception {
        for (var plan : selfHostedPlans) {
            useKeyResponse(true, plan.getKeygenPolicyId(), now.plusSeconds(60));
            assertTrue(service.hasProfessionalOrBusinessLicense(now), plan.getId());
        }
    }

    @Test void missingInvalidExpiredOrUnrecognizedKeysAreIneligible() throws Exception {
        assertFalse(service.hasProfessionalOrBusinessLicense(now));
        String knownPolicy = selfHostedPlans.get(0).getKeygenPolicyId();
        useKeyResponse(false, knownPolicy, now.plusSeconds(60));
        assertFalse(service.hasProfessionalOrBusinessLicense(now));
        useKeyResponse(true, knownPolicy, now.minusSeconds(1));
        assertFalse(service.hasProfessionalOrBusinessLicense(now));
        useKeyResponse(true, "unrecognized", now.plusSeconds(60));
        assertFalse(service.hasProfessionalOrBusinessLicense(now));
    }

    @Test void recognizesCatalogPoliciesInValidatedLicenseFilePayloads() throws Exception {
        for (var plan : selfHostedPlans) {
            useVerifiedFile(plan.getKeygenPolicyId(), "Custom display name");
            assertTrue(service.hasProfessionalOrBusinessLicense(now), plan.getId());
        }
    }

    @Test void signedNameRecognizesAnOlderFileOnlyWhenThePolicyIsOmitted() throws Exception {
        String issuedName = selfHostedPlans.get(0).getName();
        useVerifiedFile(null, issuedName);
        assertTrue(service.hasProfessionalOrBusinessLicense(now));
        useVerifiedFile("unrecognized", issuedName);
        assertFalse(service.hasProfessionalOrBusinessLicense(now));
        useVerifiedFile(null, "Other license");
        assertFalse(service.hasProfessionalOrBusinessLicense(now));
    }

    private void useKeyResponse(boolean valid, String policy, Instant expiry) throws Exception {
        var response = json.readValue("""
                {"meta":{"valid":%s},"data":{"type":"licenses",
                 "attributes":{"name":"Custom display name","expiry":"%s","metadata":{"usersCount":"5"}},
                 "relationships":{"policy":{"data":{"type":"policies","id":"%s"}}}}}
                """.formatted(valid, expiry, policy), LicenseValidationResponse.class);
        ReflectionTestUtils.setField(service, "cachedLicenseResponse", response);
        ReflectionTestUtils.setField(service, "lastCheckedTime", System.currentTimeMillis());
    }

    private void useVerifiedFile(String policy, String name) throws Exception {
        String policyRelationship = policy == null ? "" :
                ",\"policy\":{\"data\":{\"type\":\"policies\",\"id\":\"%s\"}}".formatted(policy);
        var data = json.readValue("""
                {"data":{"type":"licenses","attributes":{"name":"%s","metadata":{"usersCount":"5"}},
                 "relationships":{"entitlements":{"data":[]}%s}},"included":[],"meta":{"expiry":"%s"}}
                """.formatted(name, policyRelationship, now.plus(1, ChronoUnit.DAYS)), DecryptedLicenseData.class);
        ReflectionTestUtils.setField(service, "cachedDecryptedLicenseData", data);
        ReflectionTestUtils.setField(service, "lastCheckedTime", System.currentTimeMillis());
    }
}
